import * as XLSX from "xlsx";

export type RawCreatorRow = {
  creator_id?: unknown;
  name?: unknown;
  email?: unknown;
  niche?: unknown;
  standard_fee?: unknown;
  max_fee?: unknown;
};

export type RawInviteRow = {
  invite_id?: unknown;
  creator_id?: unknown;
  campaign?: unknown;
  deliverables?: unknown;
  post_deadline?: unknown;
  manager_email?: unknown;
};

export type ParsedCreator = {
  creatorId: string;
  name: string;
  email: string;
  niche: string;
  standardFee: number;
  maxFee: number;
};

export type ParsedInvite = {
  inviteId: string;
  creatorId: string;
  campaign: string;
  deliverables: string;
  postDeadline: string;
  managerEmail: string;
};

export type ParseResult =
  | { ok: true; creators: ParsedCreator[]; invites: ParsedInvite[] }
  | { ok: false; errors: string[] };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function str(v: unknown): string {
  if (v === undefined || v === null) return "";
  // Postgres text columns reject null bytes; strip them (and other
  // non-printable control characters) so a corrupted/malicious cell can't
  // crash the insert.
  // eslint-disable-next-line no-control-regex
  return String(v)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .trim();
}

function num(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
}

export function parseRosterWorkbook(buffer: ArrayBuffer | Buffer): ParseResult {
  const errors: string[] = [];

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: "buffer" });
  } catch {
    return { ok: false, errors: ["The file could not be read. Please upload a valid .xlsx file."] };
  }

  const creatorsSheetName = workbook.SheetNames.find(
    (n) => n.trim().toLowerCase() === "creators"
  );
  const invitationsSheetName = workbook.SheetNames.find(
    (n) => n.trim().toLowerCase() === "invitations"
  );

  if (!creatorsSheetName) {
    errors.push('Missing required sheet: "Creators".');
  }
  if (!invitationsSheetName) {
    errors.push('Missing required sheet: "Invitations".');
  }
  if (errors.length) {
    return { ok: false, errors };
  }

  const creatorRows: RawCreatorRow[] = XLSX.utils.sheet_to_json(
    workbook.Sheets[creatorsSheetName!],
    { defval: "" }
  );
  const inviteRows: RawInviteRow[] = XLSX.utils.sheet_to_json(
    workbook.Sheets[invitationsSheetName!],
    { defval: "" }
  );

  const creators: ParsedCreator[] = [];
  const creatorIds = new Set<string>();

  creatorRows.forEach((row, idx) => {
    const rowNum = idx + 2; // header is row 1
    const creatorId = str(row.creator_id);
    const name = str(row.name);
    const email = str(row.email);
    const niche = str(row.niche);
    const standardFee = num(row.standard_fee);
    const maxFee = num(row.max_fee);

    if (!creatorId && !name && !email) {
      // fully blank row, skip silently
      return;
    }
    if (!creatorId) {
      errors.push(`Creators sheet, row ${rowNum}: missing creator_id.`);
      return;
    }
    if (!email) {
      errors.push(`Creators sheet, row ${rowNum} (${creatorId}): creator has no email address.`);
      return;
    }
    if (!EMAIL_RE.test(email)) {
      errors.push(`Creators sheet, row ${rowNum} (${creatorId}): "${email}" is not a valid email.`);
      return;
    }
    if (standardFee === null || standardFee < 0 || !Number.isInteger(standardFee)) {
      errors.push(
        `Creators sheet, row ${rowNum} (${creatorId}): standard_fee is missing, negative, or not a whole number.`
      );
      return;
    }
    if (maxFee === null || maxFee < 0 || !Number.isInteger(maxFee)) {
      errors.push(
        `Creators sheet, row ${rowNum} (${creatorId}): max_fee is missing, negative, or not a whole number.`
      );
      return;
    }
    if (maxFee < standardFee) {
      errors.push(
        `Creators sheet, row ${rowNum} (${creatorId}): max_fee (${maxFee}) is lower than standard_fee (${standardFee}).`
      );
      return;
    }
    if (creatorIds.has(creatorId)) {
      errors.push(`Creators sheet: duplicate creator_id "${creatorId}".`);
      return;
    }
    creatorIds.add(creatorId);
    creators.push({ creatorId, name: name || creatorId, email, niche, standardFee, maxFee });
  });

  const invites: ParsedInvite[] = [];
  const inviteIds = new Set<string>();

  inviteRows.forEach((row, idx) => {
    const rowNum = idx + 2;
    const inviteId = str(row.invite_id);
    const creatorId = str(row.creator_id);
    const campaign = str(row.campaign);
    const deliverables = str(row.deliverables);
    const postDeadline = str(row.post_deadline);
    const managerEmail = str(row.manager_email);

    if (!inviteId && !creatorId && !campaign) {
      return; // blank row
    }
    if (!inviteId) {
      errors.push(`Invitations sheet, row ${rowNum}: missing invite_id.`);
      return;
    }
    if (inviteIds.has(inviteId)) {
      errors.push(`Invitations sheet: duplicate invite_id "${inviteId}".`);
      return;
    }
    if (!creatorId) {
      errors.push(`Invitations sheet, row ${rowNum} (${inviteId}): missing creator_id.`);
      return;
    }
    if (!creatorIds.has(creatorId)) {
      errors.push(
        `Invitations sheet, row ${rowNum} (${inviteId}): creator_id "${creatorId}" is not on the Creators sheet.`
      );
      return;
    }
    if (!managerEmail) {
      errors.push(`Invitations sheet, row ${rowNum} (${inviteId}): missing manager_email.`);
      return;
    }
    if (!EMAIL_RE.test(managerEmail)) {
      errors.push(
        `Invitations sheet, row ${rowNum} (${inviteId}): "${managerEmail}" is not a valid manager_email.`
      );
      return;
    }

    inviteIds.add(inviteId);
    invites.push({ inviteId, creatorId, campaign, deliverables, postDeadline, managerEmail });
  });

  if (creators.length === 0) {
    errors.push("Creators sheet has no valid rows.");
  }
  if (invites.length === 0 && errors.length === 0) {
    errors.push("Invitations sheet has no valid rows.");
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, creators, invites };
}
