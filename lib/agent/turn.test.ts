import { describe, expect, it } from "vitest";

import { HANDOFF_STATUS_TEXT, SEARCH_STATUS_TEXT } from "@/lib/agent/status";
import { createFakeDeps, eventsOf, type ScriptStep, testChunks, testSite } from "@/lib/agent/test-helpers";
import { MAX_MESSAGE_LENGTH } from "@/lib/widget";
import { runTurn } from "@/lib/agent/turn";

const REPLY = "Shipping takes 3-5 business days within the US.";
const respond = (reply = REPLY, extra: Partial<Extract<ScriptStep, { tool: string }>> = {}): ScriptStep => ({
  tool: "respond",
  args: { reply, risk_level: "low", used_chunk_ids: ["chunk-1", "made-up"] },
  ...extra,
});
const search = (query: string): ScriptStep => ({ tool: "search_knowledge", args: { query } });
const serverError = () => Object.assign(new Error("upstream 503"), { status: 503 });

// Short limits keep the timing tests fast; flushMs 0 sends every delta.
const fast = { firstTextTimeoutMs: 400, totalTimeoutMs: 1500, firstChunkTimeoutMs: 300, flushMs: 0 };

function run(deps: ReturnType<typeof createFakeDeps>["deps"], limits = fast) {
  return runTurn({ conversationId: "conv-1", visitorMessageId: "visitor-1", site: testSite, deps, limits });
}

describe("runTurn: graph paths", () => {
  it("streams the reply, then saves and broadcasts it as the final message", async () => {
    const { deps, world } = createFakeDeps({ script: [respond(REPLY, { chunkDelayMs: 5 })] });
    const result = await run(deps);

    expect(result.outcome).toBe("answered");
    expect(world.broadcasts[0].event).toBe("typing");

    const deltas = eventsOf(world, "delta") as { stream_id: string; seq: number; text: string }[];
    expect(deltas.length).toBeGreaterThan(1);
    // Cumulative text with increasing seq, extracted from partial JSON.
    for (let index = 1; index < deltas.length; index += 1) {
      expect(deltas[index].seq).toBe(deltas[index - 1].seq + 1);
      expect(deltas[index].text.startsWith(deltas[index - 1].text)).toBe(true);
    }
    expect(REPLY.startsWith(deltas.at(-1)!.text)).toBe(true);

    expect(world.replies).toHaveLength(1);
    const [reply] = world.replies;
    expect(reply).toMatchObject({ content: REPLY, inReplyTo: "visitor-1", id: deltas[0].stream_id });
    expect(reply.metadata.used_chunk_ids).toEqual(["chunk-1"]);

    const message = eventsOf(world, "message");
    expect(message).toEqual([expect.objectContaining({ id: reply.id, content: REPLY })]);
    // The final message comes after every delta.
    expect(world.broadcasts.at(-1)!.event).toBe("message");

    const run_ = world.runs.get("visitor-1")!;
    expect(run_.update).toMatchObject({ status: "completed", outcome: "answered", llmCalls: 1, retryCount: 0 });
    expect(run_.update!.ttftMs).not.toBeNull();
    expect(run_.update!.costUsd).toBeCloseTo(0.001);
    expect(world.steps.some((step) => step.kind === "node" && step.name === "agent")).toBe(true);
    expect(world.steps.some((step) => step.kind === "llm")).toBe(true);
  });

  it("escalates an explicit request for a human without calling the model", async () => {
    const { deps, world, model } = createFakeDeps({ script: [respond()], visitorContent: "Can I talk to a human please" });
    const result = await run(deps);

    expect(result).toMatchObject({ outcome: "escalated", reason: "visitor_requested" });
    expect(model.calls).toBe(0);
    expect(world.escalations[0]).toMatchObject({ reason: "visitor_requested", metadata: { source: "guard" } });
  });

  it("escalates through the tool without streaming anything", async () => {
    const { deps, world } = createFakeDeps({
      script: [
        {
          tool: "escalate_to_human",
          args: { reason: "high_risk", summary: "Disputed charge.", reply: "Bringing in a teammate." },
        },
      ],
    });
    const result = await run(deps);

    expect(result).toMatchObject({ outcome: "escalated", reason: "high_risk" });
    expect(eventsOf(world, "delta")).toHaveLength(0);
    expect(world.escalations[0]).toMatchObject({
      reason: "high_risk",
      summary: "Disputed charge.",
      reply: "Bringing in a teammate.",
      metadata: { source: "model", retrieved_chunk_ids: ["chunk-1"] },
    });
  });

  it("runs an extra search, shows progress, then answers using the new chunks", async () => {
    const extra = [{ ...testChunks[0], id: "chunk-2" }];
    const { deps, world, model } = createFakeDeps({
      script: [search("international shipping"), { tool: "respond", args: { reply: REPLY, risk_level: "low", used_chunk_ids: ["chunk-2"] } }],
      searchResults: extra,
    });
    const result = await run(deps);

    expect(result.outcome).toBe("answered");
    expect(world.searches.map((item) => item.query)).toEqual(["How long does shipping take?", "international shipping"]);
    const step = { id: "search-1", kind: "search", query: "international shipping" };
    const common = { stream_id: world.replies[0].id, text: SEARCH_STATUS_TEXT };
    expect(eventsOf(world, "status")).toEqual([
      { ...common, seq: 1, steps: [{ ...step, state: "active" }] },
      { ...common, seq: 2, steps: [{ ...step, state: "done", count: 1 }] },
    ]);
    expect(world.replies[0].metadata.used_chunk_ids).toEqual(["chunk-2"]);
    expect(world.runs.get("visitor-1")!.update!.searchCount).toBe(1);
    expect(world.steps.some((step) => step.kind === "tool" && step.name === "search_knowledge")).toBe(true);
    // The second model call sees the tool result.
    expect(model.inputs[1].at(-1)!.getType()).toBe("tool");
  });

  it("shows no steps when the first retrieval is enough", async () => {
    const { deps, world } = createFakeDeps({ script: [respond()] });
    await run(deps);
    expect(eventsOf(world, "status")).toHaveLength(0);
  });

  it("shows parallel searches as separate steps", async () => {
    const { deps, world } = createFakeDeps({
      script: [
        { tool: "search_knowledge", args: { query: "a" }, extraCalls: [{ tool: "search_knowledge", args: { query: "b" } }] },
        respond(),
      ],
    });
    await run(deps);

    const statuses = eventsOf(world, "status") as { steps: unknown[] }[];
    expect(statuses[0].steps).toMatchObject([
      { id: "search-1", query: "a", state: "active" },
      { id: "search-2", query: "b", state: "active" },
    ]);
    expect(statuses.at(-1)!.steps).toMatchObject([{ state: "done", count: 0 }, { state: "done", count: 0 }]);
  });

  it.each([
    ["the guard", { script: [respond()], visitorContent: "Can I talk to a human please" }],
    ["the model", { script: [{ tool: "escalate_to_human", args: { reason: "high_risk", summary: "s", reply: "r" } }] }],
    ["a failure", { script: [{ error: serverError() }] }],
  ])("shows a handoff step when %s escalates", async (_source, options) => {
    const { deps, world } = createFakeDeps(options);
    await run(deps);
    expect(eventsOf(world, "status")).toEqual([
      expect.objectContaining({ text: HANDOFF_STATUS_TEXT, steps: [{ id: "handoff", kind: "handoff", state: "active" }] }),
    ]);
  });

  it("stops when a newer visitor message exists", async () => {
    const { deps, world, model } = createFakeDeps({
      script: [respond()],
      history: [
        { id: "visitor-1", sender_type: "visitor", content: "Hi" },
        { id: "visitor-2", sender_type: "visitor", content: "Shipping times?" },
      ],
    });
    const result = await run(deps);

    expect(result.outcome).toBe("superseded");
    expect(model.calls).toBe(0);
    expect(world.replies).toHaveLength(0);
  });

  it("does nothing when the conversation is not in AI mode", async () => {
    const { deps, world, model } = createFakeDeps({ script: [respond()], mode: "human" });
    expect((await run(deps)).outcome).toBe("skipped");
    expect(model.calls).toBe(0);
    expect(world.escalations).toHaveLength(0);
  });

  it("stops before the first delta when the conversation was handed off meanwhile", async () => {
    const { deps, world } = createFakeDeps({ script: [respond()] });
    // First read is load_context; the second is the re-check before streaming.
    world.onLoadMode = (calls) => (calls >= 2 ? "human" : undefined);
    const result = await run(deps);

    expect(result.outcome).toBe("skipped");
    expect(eventsOf(world, "delta")).toHaveLength(0);
    expect(world.replies).toHaveLength(0);
    expect(world.escalations).toHaveLength(0);
  });

  it("caps the stored reply at 2000 characters", async () => {
    const long = "a".repeat(2500);
    const { deps, world } = createFakeDeps({ script: [respond(long, { pieceSize: 400 })] });
    await run(deps);

    expect(world.replies[0].content).toHaveLength(MAX_MESSAGE_LENGTH);
    const deltas = eventsOf(world, "delta") as { text: string }[];
    expect(Math.max(...deltas.map((delta) => delta.text.length))).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
  });
});

describe("runTurn: retries and failures", () => {
  it("retries a failure before the first delta and still answers", async () => {
    const { deps, world, model } = createFakeDeps({ script: [{ error: serverError() }, respond()] });
    const result = await run(deps);

    expect(result.outcome).toBe("answered");
    expect(model.calls).toBe(2);
    expect(world.runs.get("visitor-1")!.update!.retryCount).toBe(1);
  });

  it("retries a plain-text answer as a malformed response", async () => {
    const { deps, model } = createFakeDeps({ script: [{ text: "Shipping is quick!" }, respond()] });
    expect((await run(deps)).outcome).toBe("answered");
    expect(model.calls).toBe(2);
  });

  it("retries when the first chunk is too slow", async () => {
    const { deps, model } = createFakeDeps({ script: [respond(REPLY, { delayMs: 1000 }), respond()] });
    const result = await run(deps, { ...fast, firstChunkTimeoutMs: 100 });
    expect(result.outcome).toBe("answered");
    expect(model.calls).toBe(2);
  });

  it("hands off after a second failure", async () => {
    const { deps, world, model } = createFakeDeps({ script: [{ error: serverError() }, { error: serverError() }] });
    const result = await run(deps);

    expect(result).toMatchObject({ outcome: "escalated", reason: "agent_error" });
    expect(model.calls).toBe(2);
    expect(world.escalations[0]).toMatchObject({ reason: "agent_error" });
    expect(world.runs.get("visitor-1")!.update).toMatchObject({ status: "failed", outcome: "escalated" });
  });

  it("does not retry a non-retryable error", async () => {
    const badRequest = Object.assign(new Error("bad request"), { status: 400 });
    const { deps, model } = createFakeDeps({ script: [{ error: badRequest }, respond()] });
    expect((await run(deps)).outcome).toBe("escalated");
    expect(model.calls).toBe(1);
  });

  it("does not retry once text has streamed: drops the draft and hands off", async () => {
    const { deps, world, model } = createFakeDeps({ script: [respond(REPLY, { errorAfterChunks: 4 }), respond()] });
    const result = await run(deps);

    expect(result).toMatchObject({ outcome: "escalated", reason: "agent_error" });
    expect(model.calls).toBe(1);
    const deltas = eventsOf(world, "delta") as { stream_id: string }[];
    expect(deltas.length).toBeGreaterThan(0);
    expect(eventsOf(world, "stream_abort")).toEqual([{ stream_id: deltas[0].stream_id }]);
    expect(world.replies).toHaveLength(0);
  });
});

describe("runTurn: limits and timeouts", () => {
  it("hands off when the model asks for a third extra search", async () => {
    const { deps, world } = createFakeDeps({ script: [search("a"), search("b"), search("c"), respond()] });
    const result = await run(deps);

    expect(result).toMatchObject({ outcome: "escalated", reason: "agent_error" });
    expect(world.searches).toHaveLength(3); // pre-retrieve + 2 extra
    expect(world.runs.get("visitor-1")!.update!.metadata).toMatchObject({ cause: "search_limit" });
  });

  it("hands off when the graph exceeds its recursion limit", async () => {
    const { deps, world } = createFakeDeps({ script: [search("again")] });
    const result = await runTurn({
      conversationId: "conv-1",
      visitorMessageId: "visitor-1",
      site: testSite,
      deps,
      limits: { ...fast, maxExtraSearches: 100 },
    });

    expect(result).toMatchObject({ outcome: "escalated", reason: "agent_error" });
    expect(world.runs.get("visitor-1")!.update!.metadata).toMatchObject({ cause: "recursion_limit" });
  });

  it("hands off when no reply text has started in time", async () => {
    const { deps, world } = createFakeDeps({ script: [respond(REPLY, { delayMs: 5000 })] });
    const result = await run(deps, { ...fast, firstTextTimeoutMs: 150, firstChunkTimeoutMs: 5000 });

    expect(result).toMatchObject({ outcome: "escalated", reason: "agent_error" });
    expect(world.runs.get("visitor-1")!.update!.metadata).toMatchObject({ cause: "turn_timeout" });
    expect(world.runs.get("visitor-1")!.update!.latencyMs).toBeLessThan(1000);
  });

  it("does not hand off at the first-text deadline once streaming has started", async () => {
    const { deps } = createFakeDeps({ script: [respond(REPLY, { chunkDelayMs: 40 })] });
    const result = await run(deps, { ...fast, firstTextTimeoutMs: 150, totalTimeoutMs: 3000 });
    expect(result.outcome).toBe("answered");
  });

  it("stops a reply that is still streaming at the total cap", async () => {
    const { deps, world } = createFakeDeps({ script: [respond(REPLY, { chunkDelayMs: 60 })] });
    const result = await run(deps, { ...fast, firstTextTimeoutMs: 300, totalTimeoutMs: 500 });

    expect(result).toMatchObject({ outcome: "escalated", reason: "agent_error" });
    expect(world.runs.get("visitor-1")!.update!.metadata).toMatchObject({ cause: "total_timeout" });
    expect(eventsOf(world, "stream_abort")).toHaveLength(1);
    expect(world.replies).toHaveLength(0);
  });

  it("keeps the total cap while escalate_to_human arguments are still streaming", async () => {
    const { deps, world } = createFakeDeps({
      script: [
        {
          tool: "escalate_to_human",
          args: { reason: "high_risk", summary: "Disputed charge.", reply: "Bringing in a teammate." },
          chunkDelayMs: 100,
        },
      ],
    });
    const result = await run(deps, { ...fast, firstTextTimeoutMs: 150, totalTimeoutMs: 400 });

    expect(result).toMatchObject({ outcome: "escalated", reason: "agent_error" });
    expect(world.runs.get("visitor-1")!.update!.metadata).toMatchObject({ cause: "total_timeout" });
  });

  it("rejects, after recording the run, when the fallback handoff also fails", async () => {
    const { deps, world } = createFakeDeps({ script: [{ error: serverError() }, { error: serverError() }] });
    const dbError = new Error("mode update rejected");
    deps.escalate = async () => {
      throw dbError;
    };

    await expect(run(deps)).rejects.toBe(dbError);
    expect(world.runs.get("visitor-1")!.update).toMatchObject({ status: "failed", reason: "agent_error" });
  });
});

describe("runTurn: one turn per message", () => {
  it("returns duplicate for a second call on the same visitor message", async () => {
    const { deps, model } = createFakeDeps({ script: [respond()] });
    const [first, second] = await Promise.all([run(deps), run(deps)]);

    expect([first.outcome, second.outcome].sort()).toEqual(["answered", "duplicate"]);
    expect(model.calls).toBe(1);
  });

  it("returns not_found for a message that isn't a visitor message in this conversation", async () => {
    const { deps } = createFakeDeps({ script: [respond()] });
    const result = await runTurn({ conversationId: "conv-1", visitorMessageId: "nope", site: testSite, deps });
    expect(result.outcome).toBe("not_found");
  });
});
