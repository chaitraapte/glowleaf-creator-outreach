import { NextRequest, NextResponse } from "next/server";
import { Resend } from "resend";
import { fetchInboundEmailBody, parseReplyToAddress, stripQuotedReply } from "@/lib/email";
import { replyToInvite } from "@/lib/campaignService";

export const runtime = "nodejs";

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

// Resend webhook target for the `email.received` event - a real creator
// reply lands here, gets correlated to its invite via the unique
// reply+{campaignId}.{inviteId}@... address it was sent to (see
// lib/email.ts), and is fed through the exact same replyToInvite() pipeline
// that the graded reply endpoint uses. Nothing about the negotiation engine
// or classifier is duplicated for this path.
export async function POST(req: NextRequest) {
  if (!resend || !process.env.RESEND_WEBHOOK_SECRET) {
    return NextResponse.json({ ok: false, error: "Inbound email is not configured" }, { status: 404 });
  }

  const payload = await req.text();
  const svixId = req.headers.get("svix-id");
  const svixTimestamp = req.headers.get("svix-timestamp");
  const svixSignature = req.headers.get("svix-signature");
  if (!svixId || !svixTimestamp || !svixSignature) {
    return NextResponse.json({ ok: false, error: "Missing webhook signature headers" }, { status: 401 });
  }

  let event;
  try {
    event = resend.webhooks.verify({
      payload,
      headers: { id: svixId, timestamp: svixTimestamp, signature: svixSignature },
      webhookSecret: process.env.RESEND_WEBHOOK_SECRET,
    });
  } catch (err) {
    console.error("inbound webhook signature verification failed", err);
    return NextResponse.json({ ok: false, error: "Invalid webhook signature" }, { status: 401 });
  }

  if (event.type !== "email.received") {
    // Acknowledge other subscribed event types (delivered, bounced, etc.) without acting on them.
    return NextResponse.json({ ok: true, ignored: event.type });
  }

  const toAddress = event.data.to[0];
  const parsed = toAddress ? parseReplyToAddress(toAddress) : null;
  if (!parsed) {
    return NextResponse.json(
      { ok: false, error: `Could not resolve a campaign/invite from recipient address: ${toAddress ?? "(none)"}` },
      { status: 422 }
    );
  }

  let text: string;
  try {
    const full = await fetchInboundEmailBody(event.data.email_id);
    text = stripQuotedReply(full?.text ?? "");
  } catch (err) {
    console.error("failed to fetch inbound email body", err);
    return NextResponse.json({ ok: false, error: "Could not fetch email content" }, { status: 502 });
  }

  if (!text) {
    return NextResponse.json({ ok: false, error: "Email body was empty after removing quoted history" }, { status: 422 });
  }

  try {
    const result = await replyToInvite(parsed.campaignId, parsed.inviteId, text);
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 409 });
    }
    return NextResponse.json({ ok: true, status: result.status });
  } catch (err) {
    console.error("replyToInvite failed for inbound email", err);
    return NextResponse.json({ ok: false, error: "Unexpected server error" }, { status: 500 });
  }
}
