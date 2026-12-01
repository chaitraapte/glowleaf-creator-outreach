import { createGoogleGenerativeAI } from "@ai-sdk/google";

const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_API_KEY,
});

export const geminiModel = google("gemini-flash-lite-latest");

// The provided Google AI Studio key is on the free tier, capped at 15
// requests/minute for this model. A campaign of 12-15 invites (the brief's
// own realistic campaign size) can plausibly burst past that if replies
// come in quickly, and a 429 would otherwise silently degrade a real
// counter-offer into "unclear". Stay a safe margin under the real cap by
// spacing calls so at most MAX_PER_MINUTE are *started* in any rolling
// 60s window, queuing the rest rather than firing them all at once.
//
// This only holds within a single warm process - it isn't a distributed
// limiter across concurrent serverless instances - so it's paired with
// extra retries (see callers) as defense in depth, not a full guarantee.
const MAX_PER_MINUTE = 10;
const WINDOW_MS = 60_000;
const callTimestamps: number[] = [];
let queueTail: Promise<void> = Promise.resolve();

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function waitForSlot(): Promise<void> {
  while (true) {
    const now = Date.now();
    while (callTimestamps.length > 0 && now - callTimestamps[0] >= WINDOW_MS) {
      callTimestamps.shift();
    }
    if (callTimestamps.length < MAX_PER_MINUTE) {
      callTimestamps.push(now);
      return;
    }
    const waitMs = WINDOW_MS - (now - callTimestamps[0]) + 50;
    await sleep(Math.max(waitMs, 50));
  }
}

/** Serializes LLM call admission so bursts queue instead of hitting the free-tier rate limit. */
export function acquireLlmSlot(): Promise<void> {
  const next = queueTail.then(() => waitForSlot());
  // Swallow errors here so one failed caller never blocks the queue for the next.
  queueTail = next.catch(() => {});
  return next;
}
