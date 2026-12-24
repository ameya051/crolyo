import { beforeEach, describe, expect, it, vi } from "vitest";

import { testSite } from "@/lib/agent/test-helpers";
import { deleteSlackMessage, postSlackMessage } from "@/lib/api/slackApi";
import {
  buildThreadRootText,
  claimSlackThread,
  conversationThread,
  ensureSlackThread,
  formatTranscript,
} from "@/lib/escalation";
import type { WidgetConversation } from "@/lib/types";

vi.mock("@/lib/api/slackApi", () => ({ postSlackMessage: vi.fn(), deleteSlackMessage: vi.fn() }));
vi.mock("@/lib/encryption", () => ({ decrypt: (value: string) => `decrypted:${value}` }));

const db = vi.hoisted(() => ({
  update: vi.fn(),
  claimed: null as unknown,
  current: null as unknown,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      update: (values: unknown) => {
        db.update(values);
        const query = {
          eq: () => query,
          is: () => query,
          select: () => query,
          maybeSingle: async () => ({ data: db.claimed, error: null }),
        };
        return query;
      },
      select: () => ({ eq: () => ({ single: async () => ({ data: db.current, error: null }) }) }),
    }),
  }),
}));

const newConversation: WidgetConversation = {
  id: "conv-1",
  site_id: "site-1",
  slack_connection: null,
  slack_channel_id: null,
  slack_thread_ts: null,
  mode: "human",
  escalation_reason: null,
  escalation_summary: null,
};
const openThread: WidgetConversation = {
  ...newConversation,
  slack_connection: { id: "connection-old", bot_token: "old" },
  slack_channel_id: "C-old",
  slack_thread_ts: "1.1",
};
const oldThread = { connectionId: "connection-old", token: "decrypted:old", channel: "C-old", threadTs: "1.1" };

describe("Slack threads", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.claimed = null;
    db.current = null;
    vi.mocked(postSlackMessage).mockResolvedValue({ ok: true, ts: "2.2" });
  });

  it("keeps an open thread where it started after the site changes channel or workspace", async () => {
    expect(await ensureSlackThread(openThread, testSite)).toEqual(oldThread);
    expect(postSlackMessage).not.toHaveBeenCalled();
  });

  it("treats a conversation whose workspace was removed as having no thread", () => {
    expect(conversationThread({ ...openThread, slack_connection: null })).toBeNull();
  });

  it("opens new threads in the site's channel and records where", async () => {
    db.claimed = { id: "conv-1" };
    const result = await claimSlackThread("conv-1", testSite, "root");
    expect(result).toEqual({
      thread: { connectionId: "connection-1", token: "decrypted:token", channel: "C1", threadTs: "2.2" },
      created: true,
    });
    expect(postSlackMessage).toHaveBeenCalledWith("decrypted:token", { channel: "C1", text: "root" });
    expect(db.update).toHaveBeenCalledWith(
      expect.objectContaining({ slack_connection_id: "connection-1", slack_channel_id: "C1", slack_thread_ts: "2.2" })
    );
  });

  it("uses the winner's thread and deletes its own root after losing the race", async () => {
    db.current = openThread;
    expect(await claimSlackThread("conv-1", testSite, "root")).toEqual({ thread: oldThread, created: false });
    expect(deleteSlackMessage).toHaveBeenCalledWith("decrypted:token", { channel: "C1", ts: "2.2" });
  });
});

describe("formatTranscript", () => {
  it("labels each sender", () => {
    expect(
      formatTranscript([
        { sender_type: "visitor", content: "Hi" },
        { sender_type: "ai", content: "Hello!" },
        { sender_type: "agent", content: "Sam here." },
      ])
    ).toBe("Visitor: Hi\nAI: Hello!\nAgent: Sam here.");
  });

  it("keeps the newest messages when over budget and says how many were left out", () => {
    const messages = Array.from({ length: 40 }, (_, index) => ({
      sender_type: "visitor" as const,
      content: `message ${index}`,
    }));
    const transcript = formatTranscript(messages);
    expect(transcript.startsWith("(10 earlier messages not shown)")).toBe(true);
    expect(transcript).toContain("message 39");
    expect(transcript).not.toContain("message 9\n");

    const tight = formatTranscript(messages.slice(-3), 30);
    expect(tight).toContain("message 39");
    expect(tight).toContain("earlier message");
  });
});

describe("buildThreadRootText", () => {
  it("leads with the escalation reason and summary", () => {
    const text = buildThreadRootText(
      { name: "Acme" },
      { escalation_reason: "high_risk", escalation_summary: "Visitor disputes a double charge." },
      [{ sender_type: "visitor", content: "I was charged twice!" }]
    );
    expect(text.split("\n")[0]).toBe("Escalated chat from Acme: High-risk query");
    expect(text).toContain("Summary: Visitor disputes a double charge.");
    expect(text).toContain("Visitor: I was charged twice!");
    expect(text).toContain("Reply in this thread");
  });

  it("works for conversations that were never escalated", () => {
    const text = buildThreadRootText({ name: "Acme" }, { escalation_reason: null, escalation_summary: null }, []);
    expect(text.startsWith("Chat from Acme")).toBe(true);
    expect(text).not.toContain("Summary:");
  });
});
