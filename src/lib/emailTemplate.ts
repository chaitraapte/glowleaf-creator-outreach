// Wraps the plain-text email bodies from emailCopy.ts into a clean, branded
// HTML template for real sends (Gmail/Resend). The plain-text body itself
// stays the source of truth - it's what's stored in the simulated/persisted
// email record and what the classifier/tests work with - this is purely a
// presentation layer for the outbound message a real human actually reads.
// Inline styles only, since email clients strip <style> blocks and scripts.

const BRAND = "#4d6b52";
const BRAND_TINT = "#eaf0ea";
const BACKGROUND = "#faf8f4";
const FOREGROUND = "#2b2a27";
const BORDER = "#e6e1d6";
const MUTED = "#6b6b68";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function bodyToHtmlParagraphs(bodyText: string): string {
  return bodyText
    .split(/\n\n+/)
    .map((para) => {
      const escaped = escapeHtml(para).replace(/\n/g, "<br>");
      return `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:${FOREGROUND};">${escaped}</p>`;
    })
    .join("");
}

export function renderEmailHtml(subject: string, bodyText: string): string {
  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:${BACKGROUND};">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BACKGROUND};padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" cellpadding="0" cellspacing="0" style="margin-bottom:16px;">
            <tr>
              <td style="background:#ffffff;border:1px solid ${BORDER};border-radius:999px;padding:7px 16px;box-shadow:0 1px 2px rgba(0,0,0,0.04);">
                <span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${BRAND};margin-right:8px;"></span>
                <span style="font-size:12px;font-weight:600;letter-spacing:0.03em;color:${MUTED};font-family:Arial,sans-serif;">
                  Glowleaf Skincare
                </span>
              </td>
            </tr>
          </table>
          <table role="presentation" width="100%" style="max-width:560px;background:#ffffff;border:1px solid ${BORDER};border-radius:16px;overflow:hidden;">
            <tr>
              <td style="padding:32px;font-family:Arial,sans-serif;">
                ${bodyToHtmlParagraphs(bodyText)}
              </td>
            </tr>
            <tr>
              <td style="padding:16px 32px;background:${BRAND_TINT};border-top:1px solid ${BORDER};">
                <p style="margin:0;font-size:12px;color:${MUTED};font-family:Arial,sans-serif;">
                  ${escapeHtml(subject)} &middot; Glowleaf Creator Partnerships
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}
