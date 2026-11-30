import { NextRequest, NextResponse } from "next/server";
import { tickInvite } from "@/lib/campaignService";

export const runtime = "nodejs";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; inviteId: string }> }
) {
  const { id, inviteId } = await params;
  const force = req.nextUrl.searchParams.get("force") === "true";

  try {
    const result = await tickInvite(id, inviteId, force);
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 409 });
    }
    return NextResponse.json({ ok: true, status: result.status });
  } catch (err) {
    console.error("tickInvite failed", err);
    return NextResponse.json({ ok: false, error: "Unexpected server error" }, { status: 500 });
  }
}
