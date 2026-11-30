import { createOpenRouter } from "@openrouter/ai-sdk-provider";

const openrouter = createOpenRouter({
  apiKey: process.env.OPENROUTER_API_KEY,
});

// Gemini, accessed via OpenRouter's OpenAI-compatible API.
export const geminiModel = openrouter("google/gemini-2.5-flash");
