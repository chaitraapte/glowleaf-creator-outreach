import { NextRequest, NextResponse } from "next/server";
import { getCampaignSummary } from "@/lib/campaignService";
import { realEmailEnabled } from "@/lib/email";
import { gmailEnabled } from "@/lib/gmail";

export const runtime = "nodejs";


export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const summary = await getCampaignSummary(id);
    if (!summary) {
      return NextResponse.json({ ok: false, error: "Campaign not found" }, { status: 404 });
    }
    return NextResponse.json({
      ok: true,
      realEmailEnabled: realEmailEnabled(),
      gmailEnabled: gmailEnabled(),
      ...summary,
    });
  } catch (err) {
    console.error("getCampaignSummary failed", err);
    return NextResponse.json({ ok: false, error: "Unexpected server error" }, { status: 500 });
  }
}
