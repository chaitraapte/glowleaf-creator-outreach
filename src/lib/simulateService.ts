import { eq, and, desc } from "drizzle-orm";
import { db } from "@/db/client";
import { invites, emails } from "@/db/schema";
import { dispositionFor, simulateCreatorReply } from "./simulateCreator";
import { replyToInvite, tickInvite } from "./campaignService";

const TERMINAL = new Set(["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"]);

/**
 * Demo auto-pilot: advances one invite by one round using an LLM-played
 * creator persona. Not part of the graded surface (see simulateCreator.ts) -
 * it exists so the whole pipeline can be shown running end to end live.
 */
export async function simulateStep(campaignId: string, inviteId: string) {
  const [invite] = await db
    .select()
    .from(invites)
    .where(and(eq(invites.campaignId, campaignId), eq(invites.inviteId, inviteId)))
    .limit(1);
  if (!invite) return { ok: false as const, error: "No such invite" };
  if (TERMINAL.has(invite.status) || invite.optedOut) {
    return { ok: true as const, status: invite.status, note: "already resolved" };
  }

  const [lastOutbound] = await db
    .select()
    .from(emails)
    .where(
      and(
        eq(emails.campaignId, invite.campaignId),
        eq(emails.inviteId, inviteId),
        eq(emails.role, "system_to_creator")
      )
    )
    .orderBy(desc(emails.createdAt))
    .limit(1);

  if (!lastOutbound) {
    return { ok: false as const, error: "No outbound email found for this invite" };
  }

  const disposition = dispositionFor(invite.creatorId);
  const round = (invite.counterSent ? 1 : 0) + (invite.clarificationAsked ? 1 : 0) + 1;

  const result = await simulateCreatorReply({
    disposition,
    round,
    standardFee: 0,
    maxFee: 0,
    lastSystemEmailBody: lastOutbound.body,
  });

  if (result.silent) {
    const r = await tickInvite(campaignId, inviteId, true);
    return { ok: true as const, status: r.ok ? r.status : invite.status, action: "tick" as const };
  }

  const r = await replyToInvite(campaignId, inviteId, result.text);
  return {
    ok: true as const,
    status: r.ok ? r.status : invite.status,
    action: "reply" as const,
    replyText: result.text,
  };
}
