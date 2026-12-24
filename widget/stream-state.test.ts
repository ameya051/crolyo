import { describe, expect, it } from "vitest";

import type { AgentStatusStep } from "../lib/types/widget";
import { applyDelta, applyStatus, clearDraft, endActivity, NO_ACTIVITY, stepLabel } from "./stream-state";

const delta = (seq: number, text: string, stream_id = "s1") => ({ stream_id, seq, text });

describe("widget stream state", () => {
  it("starts a draft and replaces it with higher seq deltas", () => {
    const first = applyDelta(null, delta(0, "Ship"));
    expect(first).toEqual({ streamId: "s1", seq: 0, text: "Ship" });
    expect(applyDelta(first, delta(1, "Shipping takes"))).toEqual({ streamId: "s1", seq: 1, text: "Shipping takes" });
  });

  it("ignores an out-of-order or repeated delta", () => {
    const draft = applyDelta(null, delta(3, "Shipping takes 3"));
    expect(applyDelta(draft, delta(2, "Shipping"))).toBe(draft);
    expect(applyDelta(draft, delta(3, "Shipping"))).toBe(draft);
  });

  it("replaces the draft when a new stream starts", () => {
    const draft = applyDelta(null, delta(9, "old reply", "s1"));
    expect(applyDelta(draft, delta(0, "new", "s2"))).toEqual({ streamId: "s2", seq: 0, text: "new" });
  });

  it("drops the draft on abort of its own stream only", () => {
    const draft = applyDelta(null, delta(0, "Hi"));
    expect(clearDraft(draft, "s1")).toBeNull();
    expect(clearDraft(draft, "other")).toBe(draft);
  });

  it("settles the draft when the matching message arrives", () => {
    const draft = applyDelta(null, delta(0, "Hi"));
    expect(clearDraft(draft, "s1")).toBeNull();
    expect(clearDraft(draft, "visitor-msg")).toBe(draft);
  });
});

describe("widget agent activity", () => {
  const searching: AgentStatusStep = { id: "search-1", kind: "search", state: "active", query: "refunds" };
  const found: AgentStatusStep = { ...searching, state: "done", count: 2 };
  const handoff: AgentStatusStep = { id: "handoff", kind: "handoff", state: "active" };
  const status = (seq: number, steps: AgentStatusStep[], stream_id = "s1") => ({ stream_id, seq, steps, text: "" });

  it("shows the newest steps and ignores reordered events", () => {
    const state = applyStatus(NO_ACTIVITY, status(2, [found]));
    expect(state.current?.steps).toEqual([found]);
    expect(applyStatus(state, status(1, [searching]))).toBe(state);
  });

  it("ignores a late event after the turn's answer", () => {
    const ended = endActivity(NO_ACTIVITY, "s1");
    expect(applyStatus(ended, status(1, [searching]))).toBe(ended);
    expect(applyStatus(ended, status(1, [searching], "s2")).current?.streamId).toBe("s2");
  });

  it("ignores a late event after a handoff message, which has its own id", () => {
    const ended = endActivity(applyStatus(NO_ACTIVITY, status(1, [handoff])), "handoff-message");
    expect(ended.current).toBeNull();
    expect(applyStatus(ended, status(2, [handoff]))).toBe(ended);
  });

  it("still accepts a newer turn's events after an older turn's answer", () => {
    const newer = applyStatus(NO_ACTIVITY, status(1, [searching], "s2"));
    const afterOldAnswer = endActivity(newer, "s1");
    expect(applyStatus(afterOldAnswer, status(2, [found], "s2")).current?.steps).toEqual([found]);
  });

  it("ignores payloads without steps", () => {
    expect(applyStatus(NO_ACTIVITY, { text: "Checking…" } as never)).toBe(NO_ACTIVITY);
  });

  it("labels steps", () => {
    expect(stepLabel(searching)).toBe("Searching for “refunds”");
    expect(stepLabel(found)).toBe("Found 2 articles for “refunds”");
    expect(stepLabel({ ...found, count: 1 })).toBe("Found 1 article for “refunds”");
    expect(stepLabel({ ...found, count: 0 })).toBe("No match for “refunds”");
  });
});
