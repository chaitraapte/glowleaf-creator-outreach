import { NextResponse } from "next/server";
import { listUnprocessedInboundMessages, markGmailMessageProcessed, gmailEnabled } from "@/lib/gmail";
import { stripQuotedReply } from "@/lib/email";
import { findInviteByGmailThreadId, replyToInvite } from "@/lib/campaignService";

export const runtime = "nodejs";

// Manual "check for replies" trigger (Gmail has no routable custom domain to
// receive a push webhook on, unlike Resend, so polling is the pragmatic
// choice here instead of Cloud Pub/Sub push notifications). Correlates each
// unread message to its campaign/invite via Gmail's own threadId (Gmail's
// API silently drops/replaces a client-supplied Message-ID header on send,
// so Message-ID threading isn't reliable here), then runs it through the
// exact same replyToInvite() pipeline the graded reply endpoint uses.
export async function POST() {
  if (!gmailEnabled()) {
    return NextResponse.json({ ok: false, error: "Gmail is not configured." }, { status: 404 });
  }

  const results: Array<{
    gmailMessageId: string;
    from: string;
    matched: boolean;
    campaignId?: string;
    inviteId?: string;
    status?: string;
    error?: string;
  }> = [];

  try {
    const messages = await listUnprocessedInboundMessages();

    for (const msg of messages) {
      const resolved = await findInviteByGmailThreadId(msg.threadId);

      if (!resolved) {
        results.push({
          gmailMessageId: msg.gmailMessageId,
          from: msg.from,
          matched: false,
          error: "Could not correlate this message to a known invite (not a reply to one of our sent emails).",
        });
        // Deliberately NOT marked processed: this message isn't confirmed to be
        // ours, so its read/label state in the account owner's real inbox is
        // left untouched rather than risk relabeling something unrelated.
        continue;
      }

      const text = stripQuotedReply(msg.bodyText);
      if (!text) {
        results.push({
          gmailMessageId: msg.gmailMessageId,
          from: msg.from,
          matched: true,
          campaignId: resolved.campaignId,
          inviteId: resolved.inviteId,
          error: "Empty body after removing quoted history.",
        });
        await markGmailMessageProcessed(msg.gmailMessageId);
        continue;
      }

      try {
        const result = await replyToInvite(resolved.campaignId, resolved.inviteId, text);
        results.push({
          gmailMessageId: msg.gmailMessageId,
          from: msg.from,
          matched: true,
          campaignId: resolved.campaignId,
          inviteId: resolved.inviteId,
          status: result.ok ? result.status : undefined,
          error: result.ok ? undefined : result.error,
        });
      } catch (err) {
        console.error("replyToInvite failed for polled Gmail message", err);
        results.push({
          gmailMessageId: msg.gmailMessageId,
          from: msg.from,
          matched: true,
          campaignId: resolved.campaignId,
          inviteId: resolved.inviteId,
          error: "Unexpected server error while processing this reply.",
        });
      }

      await markGmailMessageProcessed(msg.gmailMessageId);
    }

    return NextResponse.json({ ok: true, checked: messages.length, results });
  } catch (err) {
    console.error("poll-gmail failed", err);
    return NextResponse.json({ ok: false, error: "Unexpected server error while polling Gmail." }, { status: 500 });
  }
}
