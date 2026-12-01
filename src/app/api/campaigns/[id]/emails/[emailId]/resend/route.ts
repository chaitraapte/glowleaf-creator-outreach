import { NextRequest, NextResponse } from "next/server";
import { eq, and } from "drizzle-orm";
import { db } from "@/db/client";
import { emails } from "@/db/schema";
import { sendRealEmail, realEmailEnabled, replyToAddressFor } from "@/lib/email";

export const runtime = "nodejs";

// Manually re-attempts a real send for one already-recorded email - for when
// a provider hiccup or a typo'd test address means the first attempt failed
// (or real sending wasn't configured yet when it was first recorded).
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; emailId: string }> }
) {
  const { id, emailId } = await params;

  if (!realEmailEnabled()) {
    return NextResponse.json(
      { ok: false, error: "Real email sending isn't configured (no Gmail or Resend credentials set)." },
      { status: 409 }
    );
  }

  const idNum = Number(emailId);
  if (!Number.isInteger(idNum)) {
    return NextResponse.json({ ok: false, error: "Invalid email id." }, { status: 400 });
  }

  const [row] = await db
    .select()
    .from(emails)
    .where(and(eq(emails.campaignId, id), eq(emails.id, idNum)))
    .limit(1);

  if (!row) {
    return NextResponse.json({ ok: false, error: "Email not found." }, { status: 404 });
  }
  if (row.role === "creator_to_system") {
    return NextResponse.json(
      { ok: false, error: "Only outbound system emails can be resent, not a recorded creator reply." },
      { status: 400 }
    );
  }

  try {
    const result = await sendRealEmail({
      to: row.toAddress,
      subject: row.subject,
      text: row.body,
      replyTo:
        row.role === "system_to_creator" && row.inviteId
          ? (replyToAddressFor(row.campaignId, row.inviteId) ?? undefined)
          : undefined,
      gmailThreadId: row.gmailThreadId ?? undefined,
    });

    await db
      .update(emails)
      .set({
        realSendAttempted: true,
        realSendOk: result.ok,
        realSendError: result.error,
        realSendMessageId: result.messageId,
        rfc822MessageId: result.rfc822MessageId,
        gmailThreadId: result.threadId ?? row.gmailThreadId,
      })
      .where(eq(emails.id, idNum));

    return NextResponse.json({ ok: true, sent: result.ok, error: result.error });
  } catch (err) {
    console.error("resend failed", err);
    return NextResponse.json({ ok: false, error: "Unexpected server error while resending." }, { status: 500 });
  }
}
