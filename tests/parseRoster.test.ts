import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { parseRosterWorkbook } from "../src/lib/parseRoster";

type Sheets = Record<string, Record<string, unknown>[]>;

function buildWorkbook(sheets: Sheets): Buffer {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
}

const baseCreators = [
  {
    creator_id: "C001",
    name: "Riya Kapoor",
    email: "riya.kapoor@example.com",
    niche: "Skincare",
    standard_fee: 10000,
    max_fee: 14000,
  },
];

const baseInvites = [
  {
    invite_id: "INV-001",
    creator_id: "C001",
    campaign: "Glow Serum Launch",
    deliverables: "1 Reel and 2 Stories",
    post_deadline: "2026-12-15",
    manager_email: "manager@example.com",
  },
];

describe("happy path", () => {
  it("parses a well-formed roster", () => {
    const buf = buildWorkbook({ Creators: baseCreators, Invitations: baseInvites });
    const result = parseRosterWorkbook(buf);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.creators).toHaveLength(1);
      expect(result.invites).toHaveLength(1);
      expect(result.creators[0].creatorId).toBe("C001");
      expect(result.invites[0].inviteId).toBe("INV-001");
    }
  });
});

describe("missing sheets", () => {
  it("fails when Creators sheet is missing", () => {
    const buf = buildWorkbook({ Invitations: baseInvites });
    const result = parseRosterWorkbook(buf);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => /Creators/i.test(e))).toBe(true);
    }
  });

  it("fails when Invitations sheet is missing", () => {
    const buf = buildWorkbook({ Creators: baseCreators });
    const result = parseRosterWorkbook(buf);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => /Invitations/i.test(e))).toBe(true);
    }
  });

  it("fails when both sheets are missing", () => {
    const buf = buildWorkbook({ Other: [{ a: 1 }] });
    const result = parseRosterWorkbook(buf);
    expect(result.ok).toBe(false);
  });
});

describe("invitation referencing unknown creator", () => {
  it("fails with a clear error naming the invite and creator id", () => {
    const buf = buildWorkbook({
      Creators: baseCreators,
      Invitations: [{ ...baseInvites[0], creator_id: "C999" }],
    });
    const result = parseRosterWorkbook(buf);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.includes("INV-001") && e.includes("C999"))).toBe(true);
    }
  });
});

describe("creator with no email", () => {
  it("fails clearly", () => {
    const buf = buildWorkbook({
      Creators: [{ ...baseCreators[0], email: "" }],
      Invitations: baseInvites,
    });
    const result = parseRosterWorkbook(buf);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => /no email/i.test(e))).toBe(true);
    }
  });

  it("fails on an obviously malformed email", () => {
    const buf = buildWorkbook({
      Creators: [{ ...baseCreators[0], email: "not-an-email" }],
      Invitations: baseInvites,
    });
    const result = parseRosterWorkbook(buf);
    expect(result.ok).toBe(false);
  });
});

describe("invitation with no manager email", () => {
  it("fails clearly", () => {
    const buf = buildWorkbook({
      Creators: baseCreators,
      Invitations: [{ ...baseInvites[0], manager_email: "" }],
    });
    const result = parseRosterWorkbook(buf);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => /manager_email/i.test(e))).toBe(true);
    }
  });
});

describe("other sanity checks", () => {
  it("fails when max_fee < standard_fee", () => {
    const buf = buildWorkbook({
      Creators: [{ ...baseCreators[0], max_fee: 5000 }],
      Invitations: baseInvites,
    });
    const result = parseRosterWorkbook(buf);
    expect(result.ok).toBe(false);
  });

  it("fails when standard_fee is a decimal (not a whole number)", () => {
    const buf = buildWorkbook({
      Creators: [{ ...baseCreators[0], standard_fee: 10000.5 }],
      Invitations: baseInvites,
    });
    const result = parseRosterWorkbook(buf);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => /whole number/i.test(e))).toBe(true);
    }
  });

  it("fails when max_fee is a decimal (not a whole number)", () => {
    const buf = buildWorkbook({
      Creators: [{ ...baseCreators[0], max_fee: 14000.75 }],
      Invitations: baseInvites,
    });
    const result = parseRosterWorkbook(buf);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => /whole number/i.test(e))).toBe(true);
    }
  });

  it("fails on duplicate creator_id", () => {
    const buf = buildWorkbook({
      Creators: [baseCreators[0], baseCreators[0]],
      Invitations: baseInvites,
    });
    const result = parseRosterWorkbook(buf);
    expect(result.ok).toBe(false);
  });

  it("fails on duplicate invite_id", () => {
    const buf = buildWorkbook({
      Creators: baseCreators,
      Invitations: [baseInvites[0], baseInvites[0]],
    });
    const result = parseRosterWorkbook(buf);
    expect(result.ok).toBe(false);
  });

  it("ignores fully blank trailing rows", () => {
    const buf = buildWorkbook({
      Creators: [...baseCreators, { creator_id: "", name: "", email: "", niche: "", standard_fee: "", max_fee: "" }],
      Invitations: [...baseInvites, { invite_id: "", creator_id: "", campaign: "", deliverables: "", post_deadline: "", manager_email: "" }],
    });
    const result = parseRosterWorkbook(buf);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.creators).toHaveLength(1);
      expect(result.invites).toHaveLength(1);
    }
  });

  it("fails on a completely garbage (non-xlsx) buffer", () => {
    const result = parseRosterWorkbook(Buffer.from("this is not an excel file"));
    expect(result.ok).toBe(false);
  });

  it("handles multiple creators and invitations", () => {
    const creators = [
      baseCreators[0],
      { creator_id: "C002", name: "Aman Shah", email: "aman@example.com", niche: "Fitness", standard_fee: 8000, max_fee: 11000 },
    ];
    const invites = [
      baseInvites[0],
      { invite_id: "INV-002", creator_id: "C002", campaign: "Glow Serum Launch", deliverables: "2 Reels", post_deadline: "2026-12-20", manager_email: "manager@example.com" },
    ];
    const buf = buildWorkbook({ Creators: creators, Invitations: invites });
    const result = parseRosterWorkbook(buf);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.creators).toHaveLength(2);
      expect(result.invites).toHaveLength(2);
    }
  });
});
