import { PostHog } from "posthog-node";

const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
const host = process.env.NEXT_PUBLIC_POSTHOG_HOST;

const posthog = key && host
  ? new PostHog(key, {
      host,
      privacyMode: false,
      flushAt: 1,
      flushInterval: 0,
      requestTimeout: 2_000,
      fetchRetryCount: 0,
    })
  : null;

if (!posthog && process.env.NODE_ENV !== "production") {
  const missingVariable = key ? "NEXT_PUBLIC_POSTHOG_HOST" : "NEXT_PUBLIC_POSTHOG_KEY";
  console.warn(
    `${missingVariable} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missingVariable} is configured`
  );
}

export type AiTraceContext = {
  distinctId: string;
  sessionId: string;
  traceId: string;
};

export async function captureAiEvent(
  context: AiTraceContext,
  event: "$ai_embedding" | "$ai_generation",
  properties: Record<string, unknown>
): Promise<void> {
  if (!posthog) return;

  try {
    posthog.captureAi({
      distinctId: context.distinctId,
      event,
      properties: {
        $ai_trace_id: context.traceId,
        $ai_session_id: context.sessionId,
        ...properties,
      },
    });
    await posthog.flush().catch(() => undefined);
  } catch {
    // Observability must not change the outcome of an AI turn.
  }
}
