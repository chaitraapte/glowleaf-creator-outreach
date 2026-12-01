import { generateObject } from "ai";
import { z } from "zod";
import type { ReplyClassification } from "./negotiation";
import { geminiModel, acquireLlmSlot } from "./llm";

const classificationSchema = z.object({
  type: z.enum(["accept", "counter", "out_of_scope", "unclear", "stop_contact", "decline"]),
  amount: z
    .number()
    .nullable()
    .describe("The fee amount in rupees the creator is asking for, only when type is 'counter'."),
  detail: z
    .string()
    .nullable()
    .describe(
      "A short description of the out-of-scope ask (e.g. exclusivity, content reuse rights), only when type is 'out_of_scope'."
    ),
});

export type ClassifyContext = {
  campaign: string;
  deliverables: string;
  offeredFee: number;
  maxFee: number;
};

const SYSTEM_PROMPT = `You are reading a creator's email reply during an influencer fee negotiation for Glowleaf, a skincare brand. Classify the reply into exactly one category:

- "accept": the creator clearly agrees to the fee that was most recently offered to them, with no new conditions.
- "counter": the creator is naming a specific fee amount they want (could be higher or lower than what was offered). Extract the numeric amount in "amount".
- "out_of_scope": the creator is asking for something the negotiation brief does not cover, such as exclusivity (not working with competitors), or the right for Glowleaf to reuse their content in ads/paid media. Put a short description in "detail". This takes priority even if they also mention a fee - if they ask for anything out of scope, classify it as out_of_scope.
- "unclear": the reply does not clearly state yes/no/a number, is vague, contradictory, or impossible to act on without more information.
- "stop_contact": the creator explicitly asks not to be emailed/contacted again, or to be removed/opted out.
- "decline": the creator clearly says no / is not interested / declines the collaboration, without asking for more money and without an out-of-scope ask.

Only set "amount" when type is "counter". Only set "detail" when type is "out_of_scope". Otherwise leave them null.`;

export async function classifyReply(
  replyText: string,
  ctx: ClassifyContext
): Promise<ReplyClassification> {
  await acquireLlmSlot();
  const { object } = await generateObject({
    model: geminiModel,
    schema: classificationSchema,
    system: SYSTEM_PROMPT,
    // Classification should be stable, not creative - sampling variance at the
    // default temperature occasionally tips a clear counter-offer into
    // "unclear". Near-zero temperature keeps this deterministic.
    temperature: 0,
    maxRetries: 4,
    prompt: `Campaign: ${ctx.campaign}
Deliverables: ${ctx.deliverables}
Fee most recently offered to the creator: ${ctx.offeredFee}
Absolute maximum Glowleaf has approved for this creator: ${ctx.maxFee}

Creator's reply:
"""
${replyText}
"""`,
  });

  switch (object.type) {
    case "counter":
      if (object.amount === null || object.amount === undefined || !Number.isFinite(object.amount)) {
        return { type: "unclear" };
      }
      return { type: "counter", amount: object.amount };
    case "out_of_scope":
      return { type: "out_of_scope", detail: object.detail ?? "an out-of-scope request" };
    case "accept":
      return { type: "accept" };
    case "stop_contact":
      return { type: "stop_contact" };
    case "decline":
      return { type: "decline" };
    case "unclear":
    default:
      return { type: "unclear" };
  }
}
