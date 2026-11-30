import { NextRequest, NextResponse } from "next/server";
import { createCampaignFromFile } from "@/lib/campaignService";

export const runtime = "nodejs";


export async function POST(req: NextRequest) {
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json(
      { ok: false, errors: ["Expected multipart/form-data with a 'file' field."] },
      { status: 400 }
    );
  }

  const file = formData.get("file");
  if (!file || typeof file === "string") {
    return NextResponse.json(
      { ok: false, errors: ["No file uploaded. Attach the roster under the 'file' field."] },
      { status: 400 }
    );
  }

  let buffer: Buffer;
  try {
    const arrayBuffer = await file.arrayBuffer();
    buffer = Buffer.from(arrayBuffer);
  } catch {
    return NextResponse.json(
      { ok: false, errors: ["Could not read the uploaded file."] },
      { status: 400 }
    );
  }

  try {
    const result = await createCampaignFromFile(buffer, file.name ?? "upload.xlsx");
    if (!result.ok) {
      return NextResponse.json({ ok: false, errors: result.errors }, { status: 422 });
    }
    return NextResponse.json({ ok: true, campaignId: result.campaignId }, { status: 201 });
  } catch (err) {
    console.error("createCampaignFromFile failed", err);
    return NextResponse.json(
      { ok: false, errors: ["Unexpected server error while processing the file."] },
      { status: 500 }
    );
  }
}
