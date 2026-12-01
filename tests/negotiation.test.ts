import { describe, it, expect } from "vitest";
import {
  initialState,
  applyReply,
  applyTick,
  type FeeContext,
} from "../src/lib/negotiation";

const fees: FeeContext = { standardFee: 10000, maxFee: 14000 };

describe("accept", () => {
  it("confirms at standard fee when accepting the initial offer", () => {
    const { state, action } = applyReply(initialState(), fees, { type: "accept" });
    expect(state.status).toBe("CONFIRMED");
    expect(state.confirmedFee).toBe(10000);
    expect(action).toEqual({ kind: "send_confirmation", fee: 10000 });
  });

  it("confirms at max fee when accepting after a counter was sent", () => {
    let s = initialState();
    s = applyReply(s, fees, { type: "counter", amount: 20000 }).state; // triggers counter to max
    const { state, action } = applyReply(s, fees, { type: "accept" });
    expect(state.status).toBe("CONFIRMED");
    expect(state.confirmedFee).toBe(14000);
    expect(action).toEqual({ kind: "send_confirmation", fee: 14000 });
  });
});

describe("counter requests within max", () => {
  it("agrees directly to any amount <= max_fee, no counter round needed", () => {
    const { state, action } = applyReply(initialState(), fees, {
      type: "counter",
      amount: 12000,
    });
    expect(state.status).toBe("CONFIRMED");
    expect(state.confirmedFee).toBe(12000);
    expect(action).toEqual({ kind: "send_confirmation", fee: 12000 });
  });

  it("agrees to exactly max_fee when requested", () => {
    const { state } = applyReply(initialState(), fees, { type: "counter", amount: 14000 });
    expect(state.status).toBe("CONFIRMED");
    expect(state.confirmedFee).toBe(14000);
  });
});

describe("counter requests above max", () => {
  it("counters once with max_fee and stays awaiting reply", () => {
    const { state, action } = applyReply(initialState(), fees, {
      type: "counter",
      amount: 25000,
    });
    expect(state.status).toBe("AWAITING_REPLY");
    expect(state.counterSent).toBe(true);
    expect(action).toEqual({ kind: "send_counter", fee: 14000 });
  });

  it("declines if creator still wants more after the one counter", () => {
    let s = initialState();
    s = applyReply(s, fees, { type: "counter", amount: 25000 }).state;
    const { state, action } = applyReply(s, fees, { type: "counter", amount: 20000 });
    expect(state.status).toBe("DECLINED");
    expect(action).toEqual({ kind: "send_decline" });
  });

  it("never sends a second counter above the original max, regardless of justification", () => {
    let s = initialState();
    s = applyReply(s, fees, { type: "counter", amount: 50000 }).state;
    expect(s.counterSent).toBe(true);
    const r2 = applyReply(s, fees, { type: "counter", amount: 16000 });
    // 16000 > maxFee(14000), counter already sent -> decline, not a second counter
    expect(r2.state.status).toBe("DECLINED");
    expect(r2.action.kind).not.toBe("send_counter");
  });

  it("still agrees if, after an above-max ask, the creator comes back within max", () => {
    let s = initialState();
    s = applyReply(s, fees, { type: "counter", amount: 25000 }).state; // counter sent w/ max
    const { state } = applyReply(s, fees, { type: "counter", amount: 13000 });
    expect(state.status).toBe("CONFIRMED");
    expect(state.confirmedFee).toBe(13000);
  });
});

describe("non-positive counter amounts (not a real monetary offer)", () => {
  it("treats a zero-amount counter as unclear, not an auto-confirmed free deal", () => {
    const { state, action } = applyReply(initialState(), fees, { type: "counter", amount: 0 });
    expect(state.status).toBe("AWAITING_CLARIFICATION");
    expect(state.confirmedFee).toBeNull();
    expect(action).toEqual({ kind: "send_clarification" });
  });

  it("treats a negative-amount counter as unclear too", () => {
    const { state } = applyReply(initialState(), fees, { type: "counter", amount: -5000 });
    expect(state.status).toBe("AWAITING_CLARIFICATION");
    expect(state.confirmedFee).toBeNull();
  });

  it("declines after a second non-positive counter, same as any other unclear-twice", () => {
    let s = initialState();
    s = applyReply(s, fees, { type: "counter", amount: 0 }).state;
    const { state, action } = applyReply(s, fees, { type: "counter", amount: 0 });
    expect(state.status).toBe("DECLINED");
    expect(action).toEqual({ kind: "send_decline" });
  });

  it("still confirms normally once a real positive amount follows a zero-amount false start", () => {
    let s = initialState();
    s = applyReply(s, fees, { type: "counter", amount: 0 }).state; // clarification asked
    const { state } = applyReply(s, fees, { type: "counter", amount: 12000 });
    expect(state.status).toBe("CONFIRMED");
    expect(state.confirmedFee).toBe(12000);
  });
});

describe("out-of-scope asks (exclusivity / content reuse)", () => {
  it("escalates without deciding, regardless of negotiation stage", () => {
    const { state, action } = applyReply(initialState(), fees, {
      type: "out_of_scope",
      detail: "wants exclusivity for 3 months",
    });
    expect(state.status).toBe("ESCALATED");
    expect(action).toEqual({
      kind: "send_escalation",
      detail: "wants exclusivity for 3 months",
    });
  });

  it("escalates even mid-counter-negotiation", () => {
    let s = initialState();
    s = applyReply(s, fees, { type: "counter", amount: 20000 }).state;
    const { state } = applyReply(s, fees, {
      type: "out_of_scope",
      detail: "wants ad reuse rights",
    });
    expect(state.status).toBe("ESCALATED");
  });
});

describe("unclear replies", () => {
  it("asks for clarification once, stays non-terminal", () => {
    const { state, action } = applyReply(initialState(), fees, { type: "unclear" });
    expect(state.status).toBe("AWAITING_CLARIFICATION");
    expect(state.clarificationAsked).toBe(true);
    expect(action).toEqual({ kind: "send_clarification" });
  });

  it("declines (treats as no) if still unclear after the one clarification ask", () => {
    let s = initialState();
    s = applyReply(s, fees, { type: "unclear" }).state;
    const { state, action } = applyReply(s, fees, { type: "unclear" });
    expect(state.status).toBe("DECLINED");
    expect(action).toEqual({ kind: "send_decline" });
  });

  it("can still confirm after one clarification round resolves the ambiguity", () => {
    let s = initialState();
    s = applyReply(s, fees, { type: "unclear" }).state;
    const { state } = applyReply(s, fees, { type: "accept" });
    expect(state.status).toBe("CONFIRMED");
    expect(state.confirmedFee).toBe(10000);
  });
});

describe("explicit decline", () => {
  it("marks DECLINED", () => {
    const { state, action } = applyReply(initialState(), fees, { type: "decline" });
    expect(state.status).toBe("DECLINED");
    expect(action).toEqual({ kind: "send_decline" });
  });
});

describe("stop contact", () => {
  it("marks DECLINED and opted out, with no outbound action", () => {
    const { state, action } = applyReply(initialState(), fees, { type: "stop_contact" });
    expect(state.status).toBe("DECLINED");
    expect(state.optedOut).toBe(true);
    expect(action).toEqual({ kind: "none" });
  });

  it("is a permanent no-op for any further replies", () => {
    let s = initialState();
    s = applyReply(s, fees, { type: "stop_contact" }).state;
    const { state, action } = applyReply(s, fees, { type: "accept" });
    expect(state).toEqual(s);
    expect(action).toEqual({ kind: "none" });
  });
});

describe("terminal states are final", () => {
  const terminalCases: Array<[string, () => ReturnType<typeof initialState>]> = [
    ["CONFIRMED", () => applyReply(initialState(), fees, { type: "accept" }).state],
    ["DECLINED", () => applyReply(initialState(), fees, { type: "decline" }).state],
    [
      "ESCALATED",
      () => applyReply(initialState(), fees, { type: "out_of_scope", detail: "x" }).state,
    ],
  ];

  for (const [label, makeState] of terminalCases) {
    it(`${label} ignores further replies`, () => {
      const terminal = makeState();
      const { state, action } = applyReply(terminal, fees, { type: "counter", amount: 1 });
      expect(state).toEqual(terminal);
      expect(action).toEqual({ kind: "none" });
    });

    it(`${label} ignores ticks`, () => {
      const terminal = makeState();
      const { state, action } = applyTick(terminal);
      expect(state).toEqual(terminal);
      expect(action).toEqual({ kind: "none" });
    });
  }
});

describe("no-response / reminder flow", () => {
  it("first tick with no reply sends exactly one reminder and stays awaiting", () => {
    const { state, action } = applyTick(initialState());
    expect(state.reminderSent).toBe(true);
    expect(state.status).toBe("AWAITING_REPLY");
    expect(action).toEqual({ kind: "send_reminder" });
  });

  it("second tick with still no reply marks NO_RESPONSE", () => {
    let s = initialState();
    s = applyTick(s).state;
    const { state, action } = applyTick(s);
    expect(state.status).toBe("NO_RESPONSE");
    expect(action).toEqual({ kind: "none" });
  });

  it("reminder flag resets after a counter is sent, so a fresh silence cycle gets its own reminder", () => {
    let s = initialState();
    s = applyTick(s).state; // reminder #1 for initial offer
    s = applyReply(s, fees, { type: "counter", amount: 50000 }).state; // counter sent, reminderSent reset
    expect(s.reminderSent).toBe(false);
    const { state, action } = applyTick(s);
    expect(action).toEqual({ kind: "send_reminder" });
    expect(state.status).toBe("AWAITING_REPLY");
  });

  it("reaches NO_RESPONSE if silent all the way through a clarification request", () => {
    let s = initialState();
    s = applyReply(s, fees, { type: "unclear" }).state; // AWAITING_CLARIFICATION, reminderSent reset
    s = applyTick(s).state; // reminder
    const { state } = applyTick(s); // no response
    expect(state.status).toBe("NO_RESPONSE");
  });

  it("opted-out creators never get reminders", () => {
    let s = initialState();
    s = applyReply(s, fees, { type: "stop_contact" }).state;
    const { state, action } = applyTick(s);
    expect(state).toEqual(s);
    expect(action).toEqual({ kind: "none" });
  });
});
