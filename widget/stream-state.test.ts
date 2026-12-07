import { describe, expect, it } from "vitest";

import { applyDelta, clearDraft } from "./stream-state";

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
