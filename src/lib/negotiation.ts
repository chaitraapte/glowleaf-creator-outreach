// Pure, deterministic negotiation rule engine. No I/O, no LLM calls here —
// this is what gets exhaustively unit tested. Reply free-text is turned into
// a ReplyClassification by classifyReply.ts (LLM-backed) *before* reaching
// this module.

export type InviteStatus =
  | "AWAITING_REPLY"
  | "AWAITING_CLARIFICATION"
  | "CONFIRMED"
  | "DECLINED"
  | "NO_RESPONSE"
  | "ESCALATED";

export const TERMINAL_STATUSES: ReadonlySet<InviteStatus> = new Set([
  "CONFIRMED",
  "DECLINED",
  "NO_RESPONSE",
  "ESCALATED",
]);

export type NegotiationState = {
  status: InviteStatus;
  counterSent: boolean;
  clarificationAsked: boolean;
  reminderSent: boolean;
  optedOut: boolean;
  confirmedFee: number | null;
};

export function initialState(): NegotiationState {
  return {
    status: "AWAITING_REPLY",
    counterSent: false,
    clarificationAsked: false,
    reminderSent: false,
    optedOut: false,
    confirmedFee: null,
  };
}

export type FeeContext = {
  standardFee: number;
  maxFee: number;
};

export type ReplyClassification =
  | { type: "accept" }
  | { type: "counter"; amount: number }
  | { type: "out_of_scope"; detail: string }
  | { type: "unclear" }
  | { type: "stop_contact" }
  | { type: "decline" };

export type EngineAction =
  | { kind: "send_counter"; fee: number }
  | { kind: "send_confirmation"; fee: number }
  | { kind: "send_decline" }
  | { kind: "send_escalation"; detail: string }
  | { kind: "send_clarification" }
  | { kind: "send_reminder" }
  | { kind: "none" };

export type EngineResult = {
  state: NegotiationState;
  action: EngineAction;
};

function currentlyOfferedFee(state: NegotiationState, fees: FeeContext): number {
  return state.counterSent ? fees.maxFee : fees.standardFee;
}

/** Applies a creator's (classified) reply to the current negotiation state. */
export function applyReply(
  state: NegotiationState,
  fees: FeeContext,
  reply: ReplyClassification
): EngineResult {
  if (state.optedOut || TERMINAL_STATUSES.has(state.status)) {
    return { state, action: { kind: "none" } };
  }

  switch (reply.type) {
    case "stop_contact": {
      return {
        state: { ...state, status: "DECLINED", optedOut: true },
        action: { kind: "none" },
      };
    }

    case "decline": {
      return { state: { ...state, status: "DECLINED" }, action: { kind: "send_decline" } };
    }

    case "out_of_scope": {
      return {
        state: { ...state, status: "ESCALATED" },
        action: { kind: "send_escalation", detail: reply.detail },
      };
    }

    case "accept": {
      const fee = currentlyOfferedFee(state, fees);
      return {
        state: { ...state, status: "CONFIRMED", confirmedFee: fee },
        action: { kind: "send_confirmation", fee },
      };
    }

    case "counter": {
      // A non-positive "counter" isn't a real monetary offer (e.g. "I'll do
      // it for free" or a joking/garbled negative number) - treat it the
      // same as an unclear reply rather than auto-confirming a nonsensical
      // zero/negative-fee deal. Still gives the benefit of the doubt once.
      if (reply.amount <= 0) {
        if (!state.clarificationAsked) {
          return {
            state: {
              ...state,
              status: "AWAITING_CLARIFICATION",
              clarificationAsked: true,
              reminderSent: false,
            },
            action: { kind: "send_clarification" },
          };
        }
        return { state: { ...state, status: "DECLINED" }, action: { kind: "send_decline" } };
      }
      if (reply.amount <= fees.maxFee) {
        return {
          state: { ...state, status: "CONFIRMED", confirmedFee: reply.amount },
          action: { kind: "send_confirmation", fee: reply.amount },
        };
      }
      // amount > maxFee
      if (!state.counterSent) {
        return {
          state: { ...state, status: "AWAITING_REPLY", counterSent: true, reminderSent: false },
          action: { kind: "send_counter", fee: fees.maxFee },
        };
      }
      // Already countered with max once; still wants more -> polite no.
      return { state: { ...state, status: "DECLINED" }, action: { kind: "send_decline" } };
    }

    case "unclear": {
      if (!state.clarificationAsked) {
        return {
          state: {
            ...state,
            status: "AWAITING_CLARIFICATION",
            clarificationAsked: true,
            reminderSent: false,
          },
          action: { kind: "send_clarification" },
        };
      }
      // Still unclear after asking once -> treat as no.
      return { state: { ...state, status: "DECLINED" }, action: { kind: "send_decline" } };
    }
  }
}

/**
 * Advances time-based state when there has been no reply at all:
 * first tick sends one reminder, second tick (still silent) marks NO_RESPONSE.
 * Only applies to non-terminal, non-opted-out invites.
 */
export function applyTick(state: NegotiationState): EngineResult {
  if (state.optedOut || TERMINAL_STATUSES.has(state.status)) {
    return { state, action: { kind: "none" } };
  }
  if (!state.reminderSent) {
    return { state: { ...state, reminderSent: true }, action: { kind: "send_reminder" } };
  }
  return { state: { ...state, status: "NO_RESPONSE" }, action: { kind: "none" } };
}
