import { describe, it, expect } from "vitest";
import { extractPlainTextBody, stripHtmlToText, type MessagePart } from "../src/lib/gmail";

function b64url(text: string): string {
  return Buffer.from(text, "utf-8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

describe("stripHtmlToText", () => {
  it("converts <br> and </p> to line breaks and removes tags", () => {
    expect(stripHtmlToText("<p>Hi there</p><p>Yes I accept<br>thanks</p>")).toBe(
      "Hi there\n\nYes I accept\nthanks"
    );
  });

  it("decodes common HTML entities", () => {
    expect(stripHtmlToText("Tom &amp; Jerry said &quot;yes&quot; &gt; no")).toBe('Tom & Jerry said "yes" > no');
  });

  it("strips script/style blocks entirely rather than leaking their content", () => {
    expect(stripHtmlToText("<style>.x{color:red}</style><p>Deal</p><script>evil()</script>")).toBe("Deal");
  });
});

describe("extractPlainTextBody", () => {
  it("returns the plain-text part directly when the message is plain-text only", () => {
    const payload: MessagePart = { mimeType: "text/plain", body: { data: b64url("Sounds great, I'm in!") } };
    expect(extractPlainTextBody(payload)).toBe("Sounds great, I'm in!");
  });

  it("falls back to stripped HTML when there is no plain-text part at all", () => {
    const payload: MessagePart = {
      mimeType: "multipart/alternative",
      parts: [{ mimeType: "text/html", body: { data: b64url("<p>Yes, <b>14000</b> works for me</p>") } }],
    };
    expect(extractPlainTextBody(payload)).toBe("Yes, 14000 works for me");
  });

  it("prefers plain text even when the HTML part comes first in the tree", () => {
    // Some mail clients emit multipart/alternative with html before plain -
    // a naive depth-first "return on first match" walk would wrongly return
    // raw HTML here instead of trying the plain-text sibling.
    const payload: MessagePart = {
      mimeType: "multipart/alternative",
      parts: [
        { mimeType: "text/html", body: { data: b64url("<p>Yes I accept</p>") } },
        { mimeType: "text/plain", body: { data: b64url("Yes I accept") } },
      ],
    };
    expect(extractPlainTextBody(payload)).toBe("Yes I accept");
  });

  it("finds the plain-text part nested inside multipart/mixed alongside an attachment", () => {
    const payload: MessagePart = {
      mimeType: "multipart/mixed",
      parts: [
        {
          mimeType: "multipart/alternative",
          parts: [
            { mimeType: "text/plain", body: { data: b64url("I need at least 20000 for this") } },
            { mimeType: "text/html", body: { data: b64url("<p>I need at least 20000 for this</p>") } },
          ],
        },
        { mimeType: "image/png", body: {} }, // attachment, no text - must not interfere
      ],
    };
    expect(extractPlainTextBody(payload)).toBe("I need at least 20000 for this");
  });

  it("falls back to raw body data for a simple message with no MIME structure", () => {
    const payload: MessagePart = { body: { data: b64url("no thanks") } };
    expect(extractPlainTextBody(payload)).toBe("no thanks");
  });

  it("returns empty string when there is truly nothing to extract", () => {
    const payload: MessagePart = { mimeType: "multipart/mixed", parts: [{ mimeType: "image/png", body: {} }] };
    expect(extractPlainTextBody(payload)).toBe("");
  });
});
