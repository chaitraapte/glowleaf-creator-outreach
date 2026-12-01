// Real email send/receive via the Gmail API, using the account owner's own
// real Gmail/Workspace mailbox (OAuth refresh token). Unlike a marketing ESP
// (Resend, SendGrid, ...), Gmail has no "verify a domain before sending to
// arbitrary recipients" restriction here - you're sending normal email as
// yourself, the same as any person emailing another person. That's what
// actually lifts the "can only send to my own address" limitation.
//
// Receiving has no equivalent of a routable custom domain either, so
// correlation uses RFC 822 Message-ID threading (In-Reply-To/References)
// instead of a unique reply address.

import { renderEmailHtml } from "./emailTemplate";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";
const PROCESSED_LABEL_NAME = "Glowleaf/Processed";

function gmailConfigured(): boolean {
  return Boolean(
    process.env.GMAIL_CLIENT_ID &&
      process.env.GMAIL_CLIENT_SECRET &&
      process.env.GMAIL_REFRESH_TOKEN &&
      process.env.GMAIL_FROM_ADDRESS
  );
}

let cachedAccessToken: { token: string; expiresAt: number } | null = null;

async function getAccessToken(): Promise<string> {
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 30_000) {
    return cachedAccessToken.token;
  }
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: process.env.GMAIL_REFRESH_TOKEN!,
      client_id: process.env.GMAIL_CLIENT_ID!,
      client_secret: process.env.GMAIL_CLIENT_SECRET!,
      grant_type: "refresh_token",
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Gmail token refresh failed: ${data.error_description ?? data.error ?? res.status}`);
  }
  cachedAccessToken = { token: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
  return data.access_token;
}

function base64url(input: string): string {
  return Buffer.from(input, "utf-8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function encodeHeaderValue(value: string): string {
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7F]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, "utf-8").toString("base64")}?=`;
}

function randomMessageId(): string {
  const id = Array.from({ length: 24 }, () => Math.floor(Math.random() * 36).toString(36)).join("");
  return `<${id}@glowleaf.app>`;
}

export type GmailSendResult = {
  attempted: boolean;
  ok: boolean;
  error: string | null;
  messageId: string | null;
  rfc822MessageId: string | null;
  threadId: string | null;
};

export async function sendGmailEmail(params: {
  to: string;
  subject: string;
  text: string;
  /**
   * An existing Gmail thread to continue (e.g. a counter-offer or
   * confirmation replying to the same invite's earlier offer email),
   * instead of starting a new thread. Omit for the first email on an invite.
   */
  threadId?: string;
}): Promise<GmailSendResult> {
  if (!gmailConfigured()) {
    return { attempted: false, ok: false, error: null, messageId: null, rfc822MessageId: null, threadId: null };
  }

  const rfc822MessageId = randomMessageId();
  const from = process.env.GMAIL_FROM_ADDRESS!;
  const boundary = `glowleaf_${Math.random().toString(36).slice(2)}`;
  const html = renderEmailHtml(params.subject, params.text);
  const subject = params.threadId && !/^Re:/i.test(params.subject) ? `Re: ${params.subject}` : params.subject;
  const raw = [
    `From: ${from}`,
    `To: ${params.to}`,
    `Subject: ${encodeHeaderValue(subject)}`,
    `Message-ID: ${rfc822MessageId}`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    ``,
    `--${boundary}`,
    `Content-Type: text/plain; charset="UTF-8"`,
    ``,
    params.text,
    ``,
    `--${boundary}`,
    `Content-Type: text/html; charset="UTF-8"`,
    ``,
    html,
    ``,
    `--${boundary}--`,
  ].join("\r\n");

  try {
    const token = await getAccessToken();
    const res = await fetch(`${GMAIL_API}/messages/send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw: base64url(raw), ...(params.threadId ? { threadId: params.threadId } : {}) }),
    });
    const data = await res.json();
    if (!res.ok) {
      return {
        attempted: true,
        ok: false,
        error: data.error?.message ?? `Gmail send failed (${res.status})`,
        messageId: null,
        rfc822MessageId: null,
        threadId: null,
      };
    }
    return {
      attempted: true,
      ok: true,
      error: null,
      messageId: data.id ?? null,
      rfc822MessageId,
      threadId: data.threadId ?? null,
    };
  } catch (err) {
    return {
      attempted: true,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      messageId: null,
      rfc822MessageId: null,
      threadId: null,
    };
  }
}

export function gmailEnabled(): boolean {
  return gmailConfigured();
}

async function gmailFetch(path: string, init?: RequestInit) {
  const token = await getAccessToken();
  const res = await fetch(`${GMAIL_API}${path}`, {
    ...init,
    headers: { ...(init?.headers ?? {}), Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message ?? `Gmail API error (${res.status})`);
  return data;
}

async function getOrCreateProcessedLabel(): Promise<string> {
  const { labels } = await gmailFetch("/labels");
  const existing = (labels as Array<{ id: string; name: string }>).find(
    (l) => l.name === PROCESSED_LABEL_NAME
  );
  if (existing) return existing.id;
  const created = await gmailFetch("/labels", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: PROCESSED_LABEL_NAME }),
  });
  return created.id;
}

function headerValue(headers: Array<{ name: string; value: string }>, name: string): string | null {
  const h = headers.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h?.value ?? null;
}

function decodeBase64url(data: string): string {
  const normalized = data.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64").toString("utf-8");
}

export function stripHtmlToText(html: string): string {
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type MessagePart = {
  mimeType?: string;
  body?: { data?: string };
  parts?: MessagePart[];
};

/**
 * Walks the whole MIME tree once, collecting the first plain-text part and
 * the first HTML part found anywhere (not just at the top level or the
 * first sibling) - a reply client can put either part first inside a
 * multipart/alternative, and an HTML-only client sends no plain-text part
 * at all. Plain text is always preferred when both exist; HTML is only
 * used, tags stripped, when it's the only option, rather than ever
 * returning raw markup as if it were the reply body.
 */
function findBodyParts(payload: MessagePart): { plain: string | null; html: string | null } {
  let plain: string | null = null;
  let html: string | null = null;

  function visit(node: MessagePart) {
    if (plain && html) return;
    if (node.mimeType === "text/plain" && node.body?.data && !plain) {
      plain = decodeBase64url(node.body.data);
    } else if (node.mimeType === "text/html" && node.body?.data && !html) {
      html = decodeBase64url(node.body.data);
    }
    for (const part of node.parts ?? []) visit(part);
  }
  visit(payload);

  if (!plain && !html && payload.body?.data) {
    // No MIME structure at all (simple non-multipart message) - last resort.
    plain = decodeBase64url(payload.body.data);
  }
  return { plain, html };
}

export function extractPlainTextBody(payload: MessagePart): string {
  const { plain, html } = findBodyParts(payload);
  if (plain) return plain;
  if (html) return stripHtmlToText(html);
  return "";
}

export type InboundGmailMessage = {
  gmailMessageId: string;
  threadId: string;
  from: string;
  subject: string;
  bodyText: string;
};

/**
 * Lists unread inbox messages that look like replies to one of our own
 * outreach emails, for manual "check for replies" polling. Scoped tightly
 * (subject must contain "INV-", which every creator-facing email we send
 * carries per the brief's own subject-line requirement) so this never
 * touches the rest of the account owner's real, personal inbox - only
 * messages that pass this filter are ever read or have their label/read
 * status changed.
 */
export async function listUnprocessedInboundMessages(): Promise<InboundGmailMessage[]> {
  if (!gmailConfigured()) return [];

  await getOrCreateProcessedLabel();
  const { messages } = await gmailFetch(
    `/messages?q=${encodeURIComponent(`in:inbox -label:"${PROCESSED_LABEL_NAME}" subject:"INV-"`)}&maxResults=20`
  );
  if (!messages || messages.length === 0) return [];

  const results: InboundGmailMessage[] = [];
  for (const m of messages as Array<{ id: string; threadId: string }>) {
    const full = await gmailFetch(`/messages/${m.id}?format=full`);
    const headers = full.payload?.headers ?? [];
    results.push({
      gmailMessageId: m.id,
      threadId: full.threadId ?? m.threadId,
      from: headerValue(headers, "From") ?? "",
      subject: headerValue(headers, "Subject") ?? "",
      bodyText: extractPlainTextBody(full.payload ?? {}),
    });
  }
  return results;
}

export async function markGmailMessageProcessed(gmailMessageId: string): Promise<void> {
  if (!gmailConfigured()) return;
  const labelId = await getOrCreateProcessedLabel();
  await gmailFetch(`/messages/${gmailMessageId}/modify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ addLabelIds: [labelId], removeLabelIds: ["UNREAD"] }),
  });
}
