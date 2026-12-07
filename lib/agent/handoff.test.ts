import { describe, expect, it } from "vitest";

import { widgetHandoff } from "@/lib/agent/handoff";
import { createFakeDeps, testSite } from "@/lib/agent/test-helpers";

const input = { conversationId: "conv-1", visitorMessageId: "visitor-1", site: testSite };

describe("widgetHandoff", () => {
  it("escalates with source widget when the message has no AI reply yet", async () => {
    const { deps, world } = createFakeDeps({ script: [] });
    world.runs.set("visitor-1", { runId: "run-1" });

    expect(await widgetHandoff({ ...input, deps })).toEqual({ escalated: true, message: null });
    expect(world.escalations[0]).toMatchObject({ reason: "agent_error", metadata: { source: "widget" } });
    expect(world.runs.get("visitor-1")!.failed).toBeTruthy();
  });

  it("does nothing when the message was already answered", async () => {
    const { deps, world } = createFakeDeps({ script: [] });
    world.replies.push({ id: "ai-1", inReplyTo: "visitor-1", content: "Hi", metadata: {} });

    expect(await widgetHandoff({ ...input, deps })).toEqual({ escalated: false, skipped: "answered" });
    expect(world.escalations).toHaveLength(0);
  });

  it("does nothing when a human already has the conversation", async () => {
    const { deps, world } = createFakeDeps({ script: [], mode: "human" });
    expect(await widgetHandoff({ ...input, deps })).toEqual({ escalated: false, skipped: "not_ai" });
    expect(world.escalations).toHaveLength(0);
  });

  it("ignores a message id from another conversation", async () => {
    const { deps } = createFakeDeps({ script: [] });
    expect(await widgetHandoff({ ...input, visitorMessageId: "other", deps })).toEqual({
      escalated: false,
      skipped: "not_found",
    });
  });
});
