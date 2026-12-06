import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ReplyStreamer } from "@/lib/agent/stream";
import { MAX_MESSAGE_LENGTH } from "@/lib/widget";

type Sent = { event: string; payload: Record<string, unknown> };

function setup(sendDelayMs = 0) {
  const sent: Sent[] = [];
  const streamer = new ReplyStreamer({
    streamId: "stream-1",
    flushMs: 100,
    send: async (event, payload) => {
      if (sendDelayMs) await new Promise((resolve) => setTimeout(resolve, sendDelayMs));
      sent.push({ event, payload });
    },
  });
  return { streamer, sent };
}

describe("ReplyStreamer", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("sends the first delta at once, then coalesces to the latest text every flush interval", async () => {
    const { streamer, sent } = setup();
    streamer.update("Hel");
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([{ event: "delta", payload: { stream_id: "stream-1", seq: 1, text: "Hel" } }]);

    streamer.update("Hello");
    streamer.update("Hello th");
    streamer.update("Hello there");
    await vi.advanceTimersByTimeAsync(50);
    expect(sent).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(60);
    expect(sent[1]).toEqual({ event: "delta", payload: { stream_id: "stream-1", seq: 2, text: "Hello there" } });
  });

  it("keeps at most one send in flight", async () => {
    const { streamer, sent } = setup(300);
    streamer.update("a");
    streamer.update("ab");
    await vi.advanceTimersByTimeAsync(150);
    expect(sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(400);
    expect(sent.map((item) => item.payload.text)).toEqual(["a", "ab"]);
  });

  it("caps the text at the stored maximum", async () => {
    const { streamer, sent } = setup();
    streamer.update("x".repeat(MAX_MESSAGE_LENGTH + 100));
    await vi.advanceTimersByTimeAsync(0);
    expect((sent[0].payload.text as string).length).toBe(MAX_MESSAGE_LENGTH);
  });

  it("finish waits for the in-flight delta and stops further sends", async () => {
    const { streamer, sent } = setup(50);
    streamer.update("a");
    const finished = streamer.finish();
    await vi.advanceTimersByTimeAsync(60);
    await finished;
    expect(sent).toHaveLength(1);
    streamer.update("ab");
    await vi.advanceTimersByTimeAsync(500);
    expect(sent).toHaveLength(1);
  });

  it("abort tells the widget to drop the draft, but only if one was shown", async () => {
    const empty = setup();
    await empty.streamer.abort();
    expect(empty.sent).toHaveLength(0);

    const { streamer, sent } = setup();
    streamer.update("Hi");
    await vi.advanceTimersByTimeAsync(0);
    await streamer.abort();
    expect(sent.at(-1)).toEqual({ event: "stream_abort", payload: { stream_id: "stream-1" } });
  });
});
