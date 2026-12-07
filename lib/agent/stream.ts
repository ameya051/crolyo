import { MAX_MESSAGE_LENGTH } from "@/lib/widget";
import { logger } from "@/lib/logger";
import type { ConversationEvent } from "@/lib/realtime";

const DEFAULT_STREAM_FLUSH_MS = 90;

function streamFlushMs(): number {
  const value = Number(process.env.STREAM_FLUSH_MS);
  return Number.isFinite(value) && value >= 20 ? value : DEFAULT_STREAM_FLUSH_MS;
}

type Send = (event: ConversationEvent, payload: Record<string, unknown>) => Promise<void>;

/**
 * Streams a growing reply to the widget as `delta` broadcasts.
 *
 * - Each delta carries the cumulative text, with an increasing `seq`, so a
 *   dropped or reordered broadcast can't corrupt the draft: the widget keeps
 *   the highest `seq` it has seen.
 * - At most one broadcast is in flight. The first goes out immediately, then
 *   one at most every `flushMs`, always carrying the latest text.
 * - `stream_id` becomes the persisted message's id, so the final `message`
 *   event replaces the draft bubble.
 */
export class ReplyStreamer {
  readonly streamId: string;
  private readonly send: Send;
  private readonly flushMs: number;
  private latest = "";
  private sent = "";
  private seq = 0;
  private closed = false;
  private pumping: Promise<void> | null = null;
  private wake: (() => void) | null = null;
  private firstTextAt: number | null = null;

  constructor(options: { streamId: string; send: Send; flushMs?: number }) {
    this.streamId = options.streamId;
    this.send = options.send;
    this.flushMs = options.flushMs ?? streamFlushMs();
  }

  /** True once any reply text has been handed to the streamer. */
  get started(): boolean {
    return this.firstTextAt !== null;
  }

  /** When the first reply text was handed to the streamer (time to first text). */
  get startedAt(): number | null {
    return this.firstTextAt;
  }

  /** Sets the cumulative reply text so far (capped at the stored maximum). */
  update(text: string): void {
    if (this.closed || !text) return;
    const capped = text.slice(0, MAX_MESSAGE_LENGTH);
    if (capped === this.latest) return;
    this.latest = capped;
    this.firstTextAt ??= Date.now();
    if (!this.pumping) this.pumping = this.pump();
  }

  /** Stops streaming and waits for any in-flight delta, so it lands before the final message. */
  async finish(): Promise<void> {
    this.closed = true;
    this.wake?.();
    await this.pumping;
  }

  /** Stops streaming and tells the widget to drop the draft. */
  async abort(): Promise<void> {
    const hadDraft = this.started;
    await this.finish();
    if (!hadDraft) return;
    try {
      await this.send("stream_abort", { stream_id: this.streamId });
    } catch (error) {
      logger.warn("agent.stream.abort_failed", { reason: error instanceof Error ? error.message : "unknown" });
    }
  }

  private async pump(): Promise<void> {
    while (!this.closed && this.latest !== this.sent) {
      const text = this.latest;
      this.seq += 1;
      try {
        await this.send("delta", { stream_id: this.streamId, seq: this.seq, text });
      } catch (error) {
        // A missed delta is harmless: the next one carries the full text.
        logger.warn("agent.stream.delta_failed", { reason: error instanceof Error ? error.message : "unknown" });
      }
      this.sent = text;
      if (this.closed) break;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, this.flushMs);
        this.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.wake = null;
    }
    this.pumping = null;
  }
}
