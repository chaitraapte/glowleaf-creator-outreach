import { NextRequest, NextResponse } from "next/server";
import { replyToInvite } from "@/lib/campaignService";

export const runtime = "nodejs";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; inviteId: string }> }
) {
  const { id, inviteId } = await params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Expected JSON body with a 'text' field." }, { status: 400 });
  }

  const rawText = (body as { text?: unknown })?.text;
  if (typeof rawText !== "string" || rawText.trim().length === 0) {
    return NextResponse.json({ ok: false, error: "'text' must be a non-empty string." }, { status: 400 });
  }

  // Postgres text columns reject null bytes outright; strip them (and other
  // non-printable control characters) so malformed input degrades gracefully
  // instead of crashing the insert.
  // eslint-disable-next-line no-control-regex
  const text = rawText.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
  if (text.trim().length === 0) {
    return NextResponse.json({ ok: false, error: "'text' must be a non-empty string." }, { status: 400 });
  }

  try {
    const result = await replyToInvite(id, inviteId, text);
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 409 });
    }
    return NextResponse.json({ ok: true, status: result.status });
  } catch (err) {
    console.error("replyToInvite failed", err);
    return NextResponse.json({ ok: false, error: "Unexpected server error" }, { status: 500 });
  }
}
