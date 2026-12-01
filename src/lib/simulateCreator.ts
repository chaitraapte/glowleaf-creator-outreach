// Demo-only "auto-pilot": plays the creator side of the conversation with an
// LLM so the whole pipeline can be shown running end-to-end without a real
// human. This is NOT part of what's graded (the graded surface is the reply
// endpoint itself, which accepts free text from anyone/anything) - it exists
// purely so the demo video can show a full negotiation happening live.

import { generateText } from "ai";
import { geminiModel, acquireLlmSlot } from "./llm";

export type CreatorDisposition =
  | "accept_standard"
  | "counter_within_max"
  | "push_past_max_then_accept"
  | "push_past_max_and_keep_pushing"
  | "asks_for_exclusivity"
  | "vague_once_then_clear"
  | "vague_twice"
  | "goes_silent"
  | "asks_to_stop_contact";

const DISPOSITIONS: CreatorDisposition[] = [
  "accept_standard",
  "counter_within_max",
  "push_past_max_then_accept",
  "push_past_max_and_keep_pushing",
  "asks_for_exclusivity",
  "vague_once_then_clear",
  "vague_twice",
  "goes_silent",
  "asks_to_stop_contact",
];

/** Deterministic pseudo-random disposition per creator, so demo runs are reproducible. */
export function dispositionFor(creatorId: string): CreatorDisposition {
  let hash = 0;
  for (let i = 0; i < creatorId.length; i++) {
    hash = (hash * 31 + creatorId.charCodeAt(i)) >>> 0;
  }
  return DISPOSITIONS[hash % DISPOSITIONS.length];
}

export type SimulateContext = {
  disposition: CreatorDisposition;
  round: number; // 1 = replying to initial offer, 2 = replying to a counter/clarification, etc.
  standardFee: number;
  maxFee: number;
  lastSystemEmailBody: string;
};

const DISPOSITION_PROMPTS: Record<CreatorDisposition, string> = {
  accept_standard: "You're happy with whatever fee was just offered. Clearly accept it.",
  counter_within_max:
    "Ask for a bit more than what was offered, but stay well within reason (not absurd).",
  push_past_max_then_accept:
    "On the first email, ask for a fee far higher than what was offered (clearly unreasonable). If the brand comes back with a lower counter-offer in a later email, accept that counter-offer.",
  push_past_max_and_keep_pushing:
    "Ask for a very high fee. If the brand counters with a lower number, push back again asking for even more - never settle.",
  asks_for_exclusivity:
    "Say you're interested, but you want exclusivity (won't work with competing skincare brands) and the right for them to reuse your content in paid ads - things the offer email didn't mention.",
  vague_once_then_clear:
    "On your first reply, be vague and non-committal (don't clearly say yes, no, or a number). If asked to clarify, clearly accept the offer on your second reply.",
  vague_twice: "Be vague and non-committal in every reply, never clearly saying yes, no, or a number.",
  goes_silent: "You do not reply at all right now.",
  asks_to_stop_contact: "Politely ask not to be contacted again about this.",
};

export async function simulateCreatorReply(
  ctx: SimulateContext
): Promise<{ silent: true } | { silent: false; text: string }> {
  if (ctx.disposition === "goes_silent") {
    return { silent: true };
  }

  await acquireLlmSlot();
  const { text } = await generateText({
    model: geminiModel,
    maxRetries: 4,
    system: `You are role-playing as a micro-influencer/creator receiving a brand collaboration email. Write a short, casual email reply (2-4 sentences) in your own words, as a real person would. Do not mention that you are an AI or that this is a simulation.

Your behavior for this reply: ${DISPOSITION_PROMPTS[ctx.disposition]}

Context: the standard fee for this kind of deal is around INR ${ctx.standardFee}, and you would never actually be offered more than roughly INR ${ctx.maxFee} by this brand (you don't know that number, it's just realistic scale for your asks).`,
    prompt: `The brand's most recent email to you said:\n"""\n${ctx.lastSystemEmailBody}\n"""\n\nWrite your reply email (body text only, no subject line).`,
  });

  return { silent: false, text };
}
