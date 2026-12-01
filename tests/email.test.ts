import { describe, it, expect, beforeEach, afterEach } from "vitest";

const ORIGINAL_ENV = { ...process.env };

async function freshEmailModule() {
  // email.ts reads env vars at module load / call time via process.env directly
  // (not cached at import), so re-importing after changing env is safe here
  // since none of the values are captured into top-level consts except the
  // Resend client itself, which we don't exercise in these tests.
  return await import("../src/lib/email");
}

describe("replyToAddressFor / parseReplyToAddress", () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    delete process.env.GMAIL_CLIENT_ID;
    delete process.env.GMAIL_CLIENT_SECRET;
    delete process.env.GMAIL_REFRESH_TOKEN;
    delete process.env.GMAIL_FROM_ADDRESS;
  });
  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it("returns null when RESEND_INBOUND_DOMAIN is not configured", async () => {
    delete process.env.RESEND_INBOUND_DOMAIN;
    const { replyToAddressFor } = await freshEmailModule();
    expect(replyToAddressFor("run_abc123", "INV-001")).toBeNull();
  });

  it("builds a unique per-invite reply address and parses it back", async () => {
    process.env.RESEND_INBOUND_DOMAIN = "abc123.resend.app";
    const { replyToAddressFor, parseReplyToAddress } = await freshEmailModule();
    const address = replyToAddressFor("run_abc123", "INV-001");
    expect(address).toBe("reply+run_abc123.INV-001@abc123.resend.app");
    expect(parseReplyToAddress(address!)).toEqual({ campaignId: "run_abc123", inviteId: "INV-001" });
  });

  it("parses correctly even when the invite id itself contains no special characters beyond a hyphen", async () => {
    const { parseReplyToAddress } = await freshEmailModule();
    expect(parseReplyToAddress("reply+run_xYz-9.INV-012@myid.resend.app")).toEqual({
      campaignId: "run_xYz-9",
      inviteId: "INV-012",
    });
  });

  it("returns null for an address that isn't one of our reply addresses", async () => {
    const { parseReplyToAddress } = await freshEmailModule();
    expect(parseReplyToAddress("riya.kapoor@example.com")).toBeNull();
    expect(parseReplyToAddress("reply@myid.resend.app")).toBeNull();
    expect(parseReplyToAddress("notreply+run_a.INV-1@myid.resend.app")).toBeNull();
  });
});

describe("realEmailEnabled", () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });
  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it("is false when no Gmail or Resend credentials are set", async () => {
    delete process.env.RESEND_API_KEY;
    delete process.env.GMAIL_CLIENT_ID;
    delete process.env.GMAIL_CLIENT_SECRET;
    delete process.env.GMAIL_REFRESH_TOKEN;
    delete process.env.GMAIL_FROM_ADDRESS;
    const { realEmailEnabled } = await freshEmailModule();
    expect(realEmailEnabled()).toBe(false);
  });

  it("sendRealEmail reports attempted:false (not an error) when not configured", async () => {
    delete process.env.RESEND_API_KEY;
    delete process.env.GMAIL_CLIENT_ID;
    delete process.env.GMAIL_CLIENT_SECRET;
    delete process.env.GMAIL_REFRESH_TOKEN;
    delete process.env.GMAIL_FROM_ADDRESS;
    const { sendRealEmail } = await freshEmailModule();
    const result = await sendRealEmail({ to: "x@example.com", subject: "s", text: "b" });
    expect(result).toEqual({
      attempted: false,
      ok: false,
      error: null,
      messageId: null,
      rfc822MessageId: null,
      threadId: null,
    });
  });
});

describe("stripQuotedReply", () => {
  it("returns the body unchanged when there is no quoted history", async () => {
    const { stripQuotedReply } = await freshEmailModule();
    expect(stripQuotedReply("Sounds great, I'm in!")).toBe("Sounds great, I'm in!");
  });

  it("strips a Gmail/Apple-Mail style 'On ... wrote:' quote block", async () => {
    const { stripQuotedReply } = await freshEmailModule();
    const body = `Yes, 13000 works for me, deal.\n\nOn Tue, Dec 1, 2026 at 10:00 AM Glowleaf <team@glowleaf.com> wrote:\n> Hi Riya, we'd love to have you...\n> Fee: INR 10000`;
    expect(stripQuotedReply(body)).toBe("Yes, 13000 works for me, deal.");
  });

  it("strips an Outlook style '-----Original Message-----' quote block", async () => {
    const { stripQuotedReply } = await freshEmailModule();
    const body = `No thanks, not interested.\n\n-----Original Message-----\nFrom: Glowleaf\nSent: Monday\nSubject: [INV-003] Collaboration invite`;
    expect(stripQuotedReply(body)).toBe("No thanks, not interested.");
  });

  it("strips a leading '>' quoted line block", async () => {
    const { stripQuotedReply } = await freshEmailModule();
    const body = `I need at least 11000 for this, please.\n> Fee: INR 10000\n> Deliverables: 1 Reel`;
    expect(stripQuotedReply(body)).toBe("I need at least 11000 for this, please.");
  });

  it("strips a mobile signature line", async () => {
    const { stripQuotedReply } = await freshEmailModule();
    const body = `yes confirmed, let's do it\n\nSent from my iPhone`;
    expect(stripQuotedReply(body)).toBe("yes confirmed, let's do it");
  });

  it("falls back to the full (trimmed) body if stripping would remove everything", async () => {
    const { stripQuotedReply } = await freshEmailModule();
    const body = `> this message is entirely a quote for some reason`;
    expect(stripQuotedReply(body)).toBe(body.trim());
  });
});
