/** The model sent no first chunk within the per-call limit. Retryable. */
export class FirstChunkTimeoutError extends Error {
  constructor(ms: number) {
    super(`No model output within ${ms}ms`);
    this.name = "FirstChunkTimeoutError";
  }
}

/** The model ended without a valid `respond` / `escalate_to_human` / `search_knowledge` call. Retryable. */
export class MalformedResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MalformedResponseError";
  }
}

/** The whole turn ran out of time. */
export class TurnTimeoutError extends Error {
  readonly cause_: "first_text" | "total";
  constructor(cause: "first_text" | "total", ms: number) {
    super(cause === "first_text" ? `No reply text within ${ms}ms` : `Turn exceeded ${ms}ms`);
    this.name = "TurnTimeoutError";
    this.cause_ = cause;
  }
}

/** The model asked for more searches than the turn allows. */
export class SearchLimitError extends Error {
  constructor(limit: number) {
    super(`More than ${limit} extra searches requested`);
    this.name = "SearchLimitError";
  }
}

/** The conversation left AI mode before any reply text was streamed. Not an error for the visitor. */
export class HandedOffError extends Error {
  constructor() {
    super("Conversation is no longer in AI mode");
    this.name = "HandedOffError";
  }
}

export function isRetryableModelError(error: unknown): boolean {
  if (error instanceof FirstChunkTimeoutError || error instanceof MalformedResponseError) return true;
  const status = (error as { status?: unknown })?.status;
  return typeof status === "number" && (status === 429 || status >= 500);
}
