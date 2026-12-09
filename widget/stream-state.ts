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
