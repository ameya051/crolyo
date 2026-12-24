import type { AgentStatusPayload, AgentStatusStep } from "../lib/types/widget";

/**
 * The AI reply as it streams in, shown as a draft bubble until the saved
 * message arrives. Deltas carry the cumulative text, so a dropped or
 * out-of-order delta is harmless: the highest `seq` wins.
 */
export type Draft = { streamId: string; seq: number; text: string };

export type DeltaPayload = { stream_id: string; seq: number; text: string };

export function applyDelta(draft: Draft | null, delta: DeltaPayload): Draft | null {
  if (!delta || typeof delta.stream_id !== "string" || typeof delta.text !== "string") return draft;
  if (draft && draft.streamId === delta.stream_id && delta.seq <= draft.seq) return draft;
  return { streamId: delta.stream_id, seq: delta.seq, text: delta.text };
}

/**
 * Drops the draft for a stream that was aborted, or whose persisted message
 * (which reuses the stream id) arrived. A different stream's draft is kept.
 */
export function clearDraft(draft: Draft | null, streamId: string): Draft | null {
  return draft && draft.streamId === streamId ? null : draft;
}

/** What the agent is doing now, and the turns whose late events must be ignored. */
export type ActivityState = {
  current: { streamId: string; seq: number; steps: AgentStatusStep[] } | null;
  ended: string[];
};

export const NO_ACTIVITY: ActivityState = { current: null, ended: [] };

/** Returns the same state when the event is stale, malformed or for a finished turn. */
export function applyStatus(state: ActivityState, status: AgentStatusPayload): ActivityState {
  if (!status || typeof status.stream_id !== "string" || !Array.isArray(status.steps)) return state;
  if (state.ended.includes(status.stream_id)) return state;
  const { current } = state;
  if (current?.streamId === status.stream_id && status.seq <= current.seq) return state;
  return { ...state, current: { streamId: status.stream_id, seq: status.seq, steps: status.steps } };
}

/**
 * A reply arrived. An answer reuses its turn's stream id. A handoff message has
 * its own id, so the turn it ends is recognised by its handoff step.
 */
export function endActivity(state: ActivityState, messageId: string): ActivityState {
  const ended = [...state.ended, messageId];
  if (state.current?.steps.some((step) => step.kind === "handoff")) ended.push(state.current.streamId);
  return { current: null, ended };
}

export function stepLabel(step: AgentStatusStep): string {
  if (step.kind === "handoff") return "Bringing in a teammate…";
  if (step.state === "active") return `Searching for “${step.query}”`;
  if (step.count === 0) return `No match for “${step.query}”`;
  return `Found ${step.count} ${step.count === 1 ? "article" : "articles"} for “${step.query}”`;
}
