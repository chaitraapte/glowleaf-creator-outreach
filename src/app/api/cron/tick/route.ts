import { NextRequest, NextResponse } from "next/server";
import { tickAllOpenInvites } from "@/lib/campaignService";

export const runtime = "nodejs";


export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (process.env.CRON_SECRET && auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const results = await tickAllOpenInvites(false);
    return NextResponse.json({ ok: true, checked: results.length });
  } catch (err) {
    console.error("cron tick failed", err);
    return NextResponse.json({ ok: false, error: "Unexpected server error" }, { status: 500 });
  }
}
