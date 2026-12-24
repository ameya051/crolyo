import { logger } from "@/lib/logger";
import type { AgentStatusPayload, AgentStatusStep } from "@/lib/types";

export const SEARCH_STATUS_TEXT = "Checking our help docs…";
export const HANDOFF_STATUS_TEXT = "Bringing in a teammate…";
const MAX_QUERY_LENGTH = 120;

type Send = (payload: AgentStatusPayload) => Promise<void>;

function displayQuery(query: string): string {
  const text = query.replace(/\s+/g, " ").trim();
  return text.length > MAX_QUERY_LENGTH ? `${text.slice(0, MAX_QUERY_LENGTH - 1).trimEnd()}…` : text;
}

/**
 * Tells the widget what the agent is doing, as `status` broadcasts.
 *
 * Each one carries every step so far with an increasing `seq`, and at most one
 * is in flight, so they can't overtake each other. Callers never wait: a slow
 * or failed broadcast must not delay the turn.
 */
export class StatusReporter {
  private steps: AgentStatusStep[] = [];
  private seq = 0;
  private dirty = false;
  private sending = false;
  private closed = false;

  constructor(
    private readonly streamId: string,
    private readonly send: Send
  ) {}

  startSearches(searches: { id: string; query: string }[]): void {
    this.set([
      ...this.steps,
      ...searches.map(({ id, query }) => ({
        id,
        kind: "search" as const,
        state: "active" as const,
        query: displayQuery(query),
      })),
    ]);
  }

  finishSearch(id: string, count: number): void {
    // Unknown once a handoff has dropped the unfinished searches.
    if (!this.steps.some((step) => step.id === id)) return;
    this.set(
      this.steps.map((step) => (step.id === id && step.kind === "search" ? { ...step, state: "done" as const, count } : step))
    );
  }

  /** The turn is going to a human; searches still running no longer matter. */
  handoff(): void {
    if (this.steps.some((step) => step.kind === "handoff")) return;
    this.set([
      ...this.steps.filter((step) => step.state === "done"),
      { id: "handoff", kind: "handoff", state: "active" },
    ]);
  }

  /** Nothing is sent after this, apart from a broadcast already in flight. */
  close(): void {
    this.closed = true;
  }

  private set(steps: AgentStatusStep[]): void {
    if (this.closed) return;
    this.steps = steps;
    this.dirty = true;
    if (!this.sending) void this.pump();
  }

  private async pump(): Promise<void> {
    this.sending = true;
    while (this.dirty && !this.closed) {
      this.dirty = false;
      this.seq += 1;
      const steps = this.steps;
      const text = steps.at(-1)?.kind === "handoff" ? HANDOFF_STATUS_TEXT : SEARCH_STATUS_TEXT;
      try {
        await this.send({ stream_id: this.streamId, seq: this.seq, steps, text });
      } catch (error) {
        logger.warn("agent.status.broadcast_failed", { reason: error instanceof Error ? error.message : "unknown" });
      }
    }
    this.sending = false;
  }
}
