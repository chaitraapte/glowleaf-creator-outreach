import { nanoid } from "nanoid";
import { eq, and } from "drizzle-orm";
import { db } from "@/db/client";
import { campaigns, creators, invites, emails } from "@/db/schema";
import { parseRosterWorkbook } from "./parseRoster";
import {
  applyReply,
  applyTick,
  initialState,
  type EngineAction,
  type FeeContext,
  type InviteStatus,
  type ReplyClassification,
} from "./negotiation";
import { classifyReply } from "./classifyReply";
import * as copy from "./emailCopy";

const REMINDER_AFTER_MS = Number(process.env.REMINDER_AFTER_MS ?? 2 * 60 * 1000);
const NO_RESPONSE_AFTER_MS = Number(process.env.NO_RESPONSE_AFTER_MS ?? 5 * 60 * 1000);

export type CreateCampaignResult =
  | { ok: true; campaignId: string }
  | { ok: false; errors: string[] };

export async function createCampaignFromFile(
  buffer: Buffer,
  fileName: string
): Promise<CreateCampaignResult> {
  const parsed = parseRosterWorkbook(buffer);
  if (!parsed.ok) {
    return { ok: false, errors: parsed.errors };
  }

  const campaignId = `run_${nanoid(10)}`;

  await db.transaction(async (tx) => {
    await tx.insert(campaigns).values({ id: campaignId, fileName, status: "processing" });

    for (const c of parsed.creators) {
      await tx.insert(creators).values({
        campaignId,
        creatorId: c.creatorId,
        name: c.name,
        email: c.email,
        niche: c.niche,
        standardFee: c.standardFee,
        maxFee: c.maxFee,
      });
    }

    for (const inv of parsed.invites) {
      const creator = parsed.creators.find((c) => c.creatorId === inv.creatorId)!;
      await tx.insert(invites).values({
        campaignId,
        inviteId: inv.inviteId,
        creatorId: inv.creatorId,
        campaignName: inv.campaign,
        deliverables: inv.deliverables,
        postDeadline: inv.postDeadline,
        managerEmail: inv.managerEmail,
        status: "AWAITING_REPLY",
      });

      const { subject, body } = copy.initialOfferEmail(
        {
          inviteId: inv.inviteId,
          creatorName: creator.name,
          campaign: inv.campaign,
          deliverables: inv.deliverables,
          postDeadline: inv.postDeadline,
        },
        creator.standardFee
      );
      await tx.insert(emails).values({
        campaignId,
        inviteId: inv.inviteId,
        role: "system_to_creator",
        toAddress: creator.email,
        subject,
        body,
      });
    }
  });

  return { ok: true, campaignId };
}

type InviteRow = typeof invites.$inferSelect;
type CreatorRow = typeof creators.$inferSelect;

async function loadInviteWithCreator(campaignId: string, inviteId: string) {
  const [invite] = await db
    .select()
    .from(invites)
    .where(and(eq(invites.campaignId, campaignId), eq(invites.inviteId, inviteId)))
    .limit(1);
  if (!invite) return null;
  const [creator] = await db
    .select()
    .from(creators)
    .where(and(eq(creators.campaignId, invite.campaignId), eq(creators.creatorId, invite.creatorId)))
    .limit(1);
  if (!creator) return null;
  return { invite, creator };
}

function stateFromRow(invite: InviteRow) {
  return {
    status: invite.status as InviteStatus,
    counterSent: invite.counterSent,
    clarificationAsked: invite.clarificationAsked,
    reminderSent: invite.reminderSent,
    optedOut: invite.optedOut,
    confirmedFee: invite.confirmedFee,
  };
}

function feesFromCreator(creator: CreatorRow): FeeContext {
  return { standardFee: creator.standardFee, maxFee: creator.maxFee };
}

function inviteCtx(invite: InviteRow, creator: CreatorRow) {
  return {
    inviteId: invite.inviteId,
    creatorName: creator.name,
    campaign: invite.campaignName ?? "",
    deliverables: invite.deliverables ?? "",
    postDeadline: invite.postDeadline ?? "",
  };
}

async function persistAction(
  campaignId: string,
  inviteId: string,
  creator: CreatorRow,
  ctx: ReturnType<typeof inviteCtx>,
  action: EngineAction
) {
  switch (action.kind) {
    case "send_confirmation": {
      const { subject, body } = copy.confirmationEmail(ctx, action.fee);
      await db.insert(emails).values({
        campaignId,
        inviteId,
        role: "system_to_creator",
        toAddress: creator.email,
        subject,
        body,
      });
      break;
    }
    case "send_counter": {
      const { subject, body } = copy.counterOfferEmail(ctx, action.fee);
      await db.insert(emails).values({
        campaignId,
        inviteId,
        role: "system_to_creator",
        toAddress: creator.email,
        subject,
        body,
      });
      break;
    }
    case "send_decline": {
      const { subject, body } = copy.declineEmail(ctx);
      await db.insert(emails).values({
        campaignId,
        inviteId,
        role: "system_to_creator",
        toAddress: creator.email,
        subject,
        body,
      });
      break;
    }
    case "send_clarification": {
      const { subject, body } = copy.clarificationEmail(ctx);
      await db.insert(emails).values({
        campaignId,
        inviteId,
        role: "system_to_creator",
        toAddress: creator.email,
        subject,
        body,
      });
      break;
    }
    case "send_reminder": {
      const { subject, body } = copy.reminderEmail(ctx);
      await db.insert(emails).values({
        campaignId,
        inviteId,
        role: "system_to_creator",
        toAddress: creator.email,
        subject,
        body,
      });
      break;
    }
    case "send_escalation": {
      const [row] = await db
        .select()
        .from(invites)
        .where(and(eq(invites.campaignId, campaignId), eq(invites.inviteId, inviteId)))
        .limit(1);
      const { subject, body } = copy.escalationEmail(ctx, action.detail);
      await db.insert(emails).values({
        campaignId,
        inviteId,
        role: "system_to_manager",
        toAddress: row!.managerEmail,
        subject,
        body,
      });
      break;
    }
    case "none":
      break;
  }
}

export type ReplyResult =
  | { ok: true; status: InviteStatus }
  | { ok: false; error: string };

export async function replyToInvite(
  campaignId: string,
  inviteId: string,
  replyText: string
): Promise<ReplyResult> {
  const loaded = await loadInviteWithCreator(campaignId, inviteId);
  if (!loaded) return { ok: false, error: `No such invite: ${inviteId} in campaign ${campaignId}` };
  const { invite, creator } = loaded;

  const state = stateFromRow(invite);
  if (["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"].includes(state.status) || state.optedOut) {
    return { ok: false, error: `Invite ${inviteId} is already resolved (${state.status}).` };
  }

  const fees = feesFromCreator(creator);
  const offeredFee = state.counterSent ? fees.maxFee : fees.standardFee;
  const ctx = inviteCtx(invite, creator);

  await db.insert(emails).values({
    campaignId: invite.campaignId,
    inviteId,
    role: "creator_to_system",
    toAddress: "system@glowleaf.internal",
    subject: `Re: [${inviteId}] ${invite.campaignName ?? ""}`,
    body: replyText,
  });

  let classification: ReplyClassification;
  try {
    classification = await classifyReply(replyText, {
      campaign: invite.campaignName ?? "",
      deliverables: invite.deliverables ?? "",
      offeredFee,
      maxFee: fees.maxFee,
    });
  } catch {
    classification = { type: "unclear" };
  }

  const { state: nextState, action } = applyReply(state, fees, classification);

  await db
    .update(invites)
    .set({
      status: nextState.status,
      counterSent: nextState.counterSent,
      clarificationAsked: nextState.clarificationAsked,
      reminderSent: nextState.reminderSent,
      optedOut: nextState.optedOut,
      confirmedFee: nextState.confirmedFee,
      lastSystemActionAt: new Date(),
      resolvedAt: ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"].includes(nextState.status)
        ? new Date()
        : null,
    })
    .where(and(eq(invites.campaignId, campaignId), eq(invites.inviteId, inviteId)));

  await persistAction(invite.campaignId, inviteId, creator, ctx, action);
  await maybeFinalizeCampaign(invite.campaignId);

  return { ok: true, status: nextState.status };
}

export async function tickInvite(
  campaignId: string,
  inviteId: string,
  force = false
): Promise<ReplyResult> {
  const loaded = await loadInviteWithCreator(campaignId, inviteId);
  if (!loaded) return { ok: false, error: `No such invite: ${inviteId} in campaign ${campaignId}` };
  const { invite, creator } = loaded;

  const state = stateFromRow(invite);
  if (["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"].includes(state.status) || state.optedOut) {
    return { ok: true, status: state.status };
  }

  const elapsed = Date.now() - new Date(invite.lastSystemActionAt).getTime();
  const threshold = state.reminderSent ? NO_RESPONSE_AFTER_MS : REMINDER_AFTER_MS;
  if (!force && elapsed < threshold) {
    return { ok: true, status: state.status };
  }

  const ctx = inviteCtx(invite, creator);
  const { state: nextState, action } = applyTick(state);

  await db
    .update(invites)
    .set({
      status: nextState.status,
      reminderSent: nextState.reminderSent,
      lastSystemActionAt: new Date(),
      resolvedAt: nextState.status === "NO_RESPONSE" ? new Date() : null,
    })
    .where(and(eq(invites.campaignId, campaignId), eq(invites.inviteId, inviteId)));

  await persistAction(invite.campaignId, inviteId, creator, ctx, action);
  await maybeFinalizeCampaign(invite.campaignId);

  return { ok: true, status: nextState.status };
}

export async function tickAllOpenInvites(force = false) {
  const openInvites = await db
    .select({ campaignId: invites.campaignId, inviteId: invites.inviteId })
    .from(invites)
    .where(eq(invites.optedOut, false));

  const results: ReplyResult[] = [];
  for (const row of openInvites) {
    results.push(await tickInvite(row.campaignId, row.inviteId, force));
  }
  return results;
}

export async function getCampaignSummary(campaignId: string) {
  const [campaign] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
  if (!campaign) return null;

  const inviteRows = await db.select().from(invites).where(eq(invites.campaignId, campaignId));
  const emailRows = await db
    .select()
    .from(emails)
    .where(eq(emails.campaignId, campaignId))
    .orderBy(emails.createdAt);

  return {
    campaign,
    invites: inviteRows,
    emails: emailRows,
    lines: inviteRows.map((i) => ({
      inviteId: i.inviteId,
      status: i.status,
      fee: i.confirmedFee,
    })),
  };
}

async function maybeFinalizeCampaign(campaignId: string) {
  const [campaign] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
  if (!campaign || campaign.status === "completed") return;

  const inviteRows = await db.select().from(invites).where(eq(invites.campaignId, campaignId));
  if (inviteRows.length === 0) return;

  const allTerminal = inviteRows.every((i) =>
    ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"].includes(i.status)
  );
  if (!allTerminal) return;

  const byManager = new Map<string, typeof inviteRows>();
  for (const inv of inviteRows) {
    const list = byManager.get(inv.managerEmail) ?? [];
    list.push(inv);
    byManager.set(inv.managerEmail, list);
  }

  for (const [managerEmail, inviteList] of byManager) {
    const lines = inviteList.map((i) => ({
      inviteId: i.inviteId,
      status: i.status,
      fee: i.confirmedFee,
    }));
    await db.insert(emails).values({
      campaignId,
      inviteId: null,
      role: "system_to_manager",
      toAddress: managerEmail,
      subject: copy.summaryEmailSubject(),
      body: copy.summaryEmailBody(lines),
    });
  }

  await db.update(campaigns).set({ status: "completed" }).where(eq(campaigns.id, campaignId));
}
