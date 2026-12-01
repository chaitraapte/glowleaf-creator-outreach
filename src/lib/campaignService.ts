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
import { sendRealEmail, replyToAddressFor } from "./email";
import { stripControlChars } from "./sanitize";

const REMINDER_AFTER_MS = Number(process.env.REMINDER_AFTER_MS ?? 2 * 60 * 1000);
const NO_RESPONSE_AFTER_MS = Number(process.env.NO_RESPONSE_AFTER_MS ?? 5 * 60 * 1000);

/**
 * Always records the email in the simulated/persisted layer first, then
 * best-effort attempts a real send via Resend if configured. A real-send
 * failure (provider down, invalid key, etc.) is caught and logged here and
 * never propagates - the simulated record always exists regardless, and the
 * negotiation pipeline must never break because of an email provider issue.
 */
async function recordAndSendEmail(params: {
  campaignId: string;
  inviteId: string | null;
  role: "system_to_creator" | "system_to_manager";
  toAddress: string;
  subject: string;
  body: string;
  replyTo?: string;
}): Promise<number> {
  const [row] = await db
    .insert(emails)
    .values({
      campaignId: params.campaignId,
      inviteId: params.inviteId,
      role: params.role,
      toAddress: params.toAddress,
      subject: params.subject,
      body: params.body,
    })
    .returning({ id: emails.id });

  try {
    const gmailThreadId =
      params.role === "system_to_creator" && params.inviteId
        ? await getExistingGmailThreadId(params.campaignId, params.inviteId)
        : undefined;
    const result = await sendRealEmail({
      to: params.toAddress,
      subject: params.subject,
      text: params.body,
      replyTo: params.replyTo,
      gmailThreadId,
    });
    if (result.attempted) {
      await db
        .update(emails)
        .set({
          realSendAttempted: true,
          realSendOk: result.ok,
          realSendError: result.error,
          realSendMessageId: result.messageId,
          rfc822MessageId: result.rfc822MessageId,
          gmailThreadId: result.threadId,
        })
        .where(eq(emails.id, row.id));
    }
  } catch (err) {
    console.error("real email send failed", err);
  }

  return row.id;
}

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

  // Real email sends happen after the transaction commits (a sent email
  // can't be rolled back, so it must never be tied to transaction atomicity).
  // Collect what needs sending while the rows are written atomically inside it.
  const toSend: { inviteId: string; toAddress: string; subject: string; body: string }[] = [];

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
      toSend.push({ inviteId: inv.inviteId, toAddress: creator.email, subject, body });
    }
  });

  for (const item of toSend) {
    try {
      const result = await sendRealEmail({
        to: item.toAddress,
        subject: item.subject,
        text: item.body,
        replyTo: replyToAddressFor(campaignId, item.inviteId) ?? undefined,
      });
      if (result.attempted) {
        await db
          .update(emails)
          .set({
            realSendAttempted: true,
            realSendOk: result.ok,
            realSendError: result.error,
            realSendMessageId: result.messageId,
            rfc822MessageId: result.rfc822MessageId,
            gmailThreadId: result.threadId,
          })
          .where(and(eq(emails.campaignId, campaignId), eq(emails.inviteId, item.inviteId)));
      }
    } catch (err) {
      console.error("real email send failed for initial offer", err);
    }
  }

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
  const replyTo = replyToAddressFor(campaignId, inviteId) ?? undefined;

  switch (action.kind) {
    case "send_confirmation": {
      const { subject, body } = copy.confirmationEmail(ctx, action.fee);
      await recordAndSendEmail({
        campaignId,
        inviteId,
        role: "system_to_creator",
        toAddress: creator.email,
        subject,
        body,
        replyTo,
      });
      break;
    }
    case "send_counter": {
      const { subject, body } = copy.counterOfferEmail(ctx, action.fee);
      await recordAndSendEmail({
        campaignId,
        inviteId,
        role: "system_to_creator",
        toAddress: creator.email,
        subject,
        body,
        replyTo,
      });
      break;
    }
    case "send_decline": {
      const { subject, body } = copy.declineEmail(ctx);
      await recordAndSendEmail({
        campaignId,
        inviteId,
        role: "system_to_creator",
        toAddress: creator.email,
        subject,
        body,
        replyTo,
      });
      break;
    }
    case "send_clarification": {
      const { subject, body } = copy.clarificationEmail(ctx);
      await recordAndSendEmail({
        campaignId,
        inviteId,
        role: "system_to_creator",
        toAddress: creator.email,
        subject,
        body,
        replyTo,
      });
      break;
    }
    case "send_reminder": {
      const { subject, body } = copy.reminderEmail(ctx);
      await recordAndSendEmail({
        campaignId,
        inviteId,
        role: "system_to_creator",
        toAddress: creator.email,
        subject,
        body,
        replyTo,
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
      await recordAndSendEmail({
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
  rawReplyText: string
): Promise<ReplyResult> {
  // Sanitized here (not just at the HTTP layer) so every entry point into
  // this function - the reply API route, the inbound real-email webhook,
  // tests - gets the same protection against null bytes/control characters
  // that would otherwise crash the DB insert below.
  const replyText = stripControlChars(rawReplyText).trim();
  if (replyText.length === 0) {
    return { ok: false, error: "Reply text was empty after sanitization." };
  }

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

  // Optimistic concurrency guard: the WHERE clause only matches if the row's
  // status is still exactly what we read at the top of this function. Two
  // replies arriving for the same invite at nearly the same time (e.g. a
  // retried webhook delivery, or a double-submitted form) would otherwise
  // both pass the "not already resolved" check above, both compute a
  // transition, and both write + email - potentially sending a creator a
  // confirmation and a decline for the same deal. Whichever request's write
  // lands first wins; the loser's update affects zero rows, and it stops
  // here without sending any email or touching campaign finalization.
  const updated = await db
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
    .where(
      and(
        eq(invites.campaignId, campaignId),
        eq(invites.inviteId, inviteId),
        eq(invites.status, state.status)
      )
    )
    .returning({ rowId: invites.rowId });

  if (updated.length === 0) {
    return {
      ok: false,
      error: `Invite ${inviteId} was updated by another request at the same time; this reply was not applied.`,
    };
  }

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

  // Same optimistic concurrency guard as replyToInvite - protects against a
  // concurrent tick (e.g. manual + cron firing together) double-sending a
  // reminder, and against a tick racing a genuine reply arriving at the same
  // moment (whichever write lands first wins; the other is a no-op here).
  const updated = await db
    .update(invites)
    .set({
      status: nextState.status,
      reminderSent: nextState.reminderSent,
      lastSystemActionAt: new Date(),
      resolvedAt: nextState.status === "NO_RESPONSE" ? new Date() : null,
    })
    .where(
      and(
        eq(invites.campaignId, campaignId),
        eq(invites.inviteId, inviteId),
        eq(invites.status, state.status)
      )
    )
    .returning({ rowId: invites.rowId });

  if (updated.length === 0) {
    return { ok: true, status: state.status };
  }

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

/**
 * Resolves which campaign/invite an outbound email belongs to, given Gmail's
 * own threadId - used to correlate an inbound reply back to the right
 * invite. (Gmail's API silently drops/replaces a client-supplied Message-ID
 * header on send, so threadId - a field Gmail returns directly, not a
 * header - is the reliable correlation key, not RFC 822 Message-ID.)
 */
export async function findInviteByGmailThreadId(
  threadId: string
): Promise<{ campaignId: string; inviteId: string } | null> {
  const [row] = await db
    .select({ campaignId: emails.campaignId, inviteId: emails.inviteId })
    .from(emails)
    .where(eq(emails.gmailThreadId, threadId))
    .limit(1);
  if (!row || !row.inviteId) return null;
  return { campaignId: row.campaignId, inviteId: row.inviteId };
}

/** The Gmail thread an invite's conversation is already on, if any (so a follow-up send continues it instead of starting a new thread). */
async function getExistingGmailThreadId(campaignId: string, inviteId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ gmailThreadId: emails.gmailThreadId })
    .from(emails)
    .where(
      and(eq(emails.campaignId, campaignId), eq(emails.inviteId, inviteId), eq(emails.role, "system_to_creator"))
    )
    .orderBy(emails.createdAt)
    .limit(1);
  return row?.gmailThreadId ?? undefined;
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
    await recordAndSendEmail({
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
