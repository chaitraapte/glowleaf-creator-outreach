// Postgres text columns reject null bytes outright. Strip them (and other
// non-printable control characters) from any untrusted free text before it
// reaches the database, regardless of entry point (HTTP reply endpoint,
// inbound email webhook, roster cell values), so malformed input degrades
// gracefully instead of crashing an insert.
export function stripControlChars(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}
