// Real email sending/receiving via Resend. Strictly additive on top of the
// simulated, DB-persisted email layer in campaignService.ts - every email is
// always recorded there regardless of whether this is configured. Real
// sending only activates when RESEND_API_KEY is set, and any failure here is
// caught by the caller so it can never break the negotiation engine.

import { Resend } from "resend";

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

export function realEmailEnabled(): boolean {
  return resend !== null;
}

export type SendResult = {
  attempted: boolean;
  ok: boolean;
  error: string | null;
  messageId: string | null;
};

export async function sendRealEmail(params: {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
}): Promise<SendResult> {
  if (!resend) {
    return { attempted: false, ok: false, error: null, messageId: null };
  }

  const from = process.env.RESEND_FROM_ADDRESS ?? "onboarding@resend.dev";

  try {
    const result = await resend.emails.send({
      from,
      to: params.to,
      subject: params.subject,
      text: params.text,
      ...(params.replyTo ? { replyTo: params.replyTo } : {}),
    });
    if (result.error) {
      return { attempted: true, ok: false, error: result.error.message, messageId: null };
    }
    return { attempted: true, ok: true, error: null, messageId: result.data?.id ?? null };
  } catch (err) {
    return {
      attempted: true,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      messageId: null,
    };
  }
}

export async function fetchInboundEmailBody(
  emailId: string
): Promise<{ text: string; html: string | null } | null> {
  if (!resend) return null;
  try {
    const { data } = await resend.emails.receiving.get(emailId);
    if (!data) return null;
    return { text: data.text ?? "", html: data.html ?? null };
  } catch {
    return null;
  }
}

// A unique per-invite inbound address, used as the Reply-To on every
// creator-facing email, so a real reply routes back to us with zero
// ambiguity - no parsing of subject lines or quoted thread text needed to
// know which campaign/invite it belongs to. invite_id is only unique within
// a campaign (see campaignService.ts), hence encoding both.
export function replyToAddressFor(campaignId: string, inviteId: string): string | null {
  const domain = process.env.RESEND_INBOUND_DOMAIN;
  if (!domain) return null;
  return `reply+${campaignId}.${inviteId}@${domain}`;
}

const REPLY_ADDRESS_RE = /^reply\+([^.@]+)\.([^@]+)@/i;

export function parseReplyToAddress(
  address: string
): { campaignId: string; inviteId: string } | null {
  const match = REPLY_ADDRESS_RE.exec(address.trim());
  if (!match) return null;
  return { campaignId: match[1], inviteId: match[2] };
}

// Real replies carry the whole thread quoted below the new text. Strip the
// common client-added quote markers so only the creator's actual new words
// reach the classifier and get stored, instead of several KB of history.
const QUOTE_MARKERS = [
  /^On .+ wrote:\s*$/m, // Gmail/Apple Mail
  /^-{2,}\s*Original Message\s*-{2,}/m, // Outlook
  /^From:\s.*$/m, // Outlook/Exchange header block start
  /^>.*$/m, // leading '>' quoted line
  /^Sent from my (iPhone|iPad|Android)/m,
];

export function stripQuotedReply(body: string): string {
  let text = body.replace(/\r\n/g, "\n");
  let cutIndex = text.length;
  for (const marker of QUOTE_MARKERS) {
    const m = marker.exec(text);
    if (m && m.index < cutIndex) cutIndex = m.index;
  }
  text = text.slice(0, cutIndex).trim();
  return text.length > 0 ? text : body.trim();
}
