"""Best-effort AI Observability capture for OpenRouter embedding calls."""

import os
from time import monotonic

from posthog import Posthog

from ingest_worker.config import Settings
from ingest_worker.logging_setup import log


class AiObservability:
    def __init__(self, settings: Settings) -> None:
        key = settings.posthog_api_key
        host = settings.posthog_host
        if key and host:
            self._client: Posthog | None = Posthog(key, host=host, privacy_mode=False)
            return

        self._client = None
        if os.getenv("ENVIRONMENT") != "production":
            missing_variable = "POSTHOG_HOST" if key else "POSTHOG_API_KEY"
            log.warning(
                "posthog.ai.unconfigured",
                message=(
                    f"{missing_variable} variable required by PostHog is missing or un-configured, "
                    f"this causes events to be silently missed. This error stops appearing once "
                    f"{missing_variable} is configured"
                ),
            )

    def capture_embedding(
        self,
        *,
        trace_id: str,
        batch: list[str],
        model: str,
        started_at: float,
        http_status: int | None = None,
        error_type: str | None = None,
    ) -> None:
        if self._client is None:
            return

        properties: dict[str, object] = {
            "$ai_trace_id": trace_id,
            "$ai_session_id": None,
            "$ai_model": model,
            "$ai_provider": "openrouter",
            "$ai_input": batch,
            "$ai_latency": monotonic() - started_at,
        }
        if http_status is not None:
            properties["$ai_http_status"] = http_status
        if error_type is not None:
            properties["$ai_is_error"] = True
            properties["$ai_error"] = error_type

        try:
            self._client.capture_ai("$ai_embedding", distinct_id=trace_id, properties=properties)
        except Exception as error:  # observability must not interrupt a sync
            log.warning("posthog.ai.capture_failed", error=type(error).__name__)

    def shutdown(self) -> None:
        if self._client is None:
            return
        try:
            self._client.shutdown()
        except Exception as error:  # shutdown telemetry must not block worker shutdown
            log.warning("posthog.ai.shutdown_failed", error=type(error).__name__)
