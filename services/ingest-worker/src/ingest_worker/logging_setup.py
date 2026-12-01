import logging
import os
import sys

import structlog
from opentelemetry.exporter.otlp.proto.http._log_exporter import OTLPLogExporter
from opentelemetry.sdk._logs import LoggerProvider, LoggingHandler
from opentelemetry.sdk._logs.export import BatchLogRecordProcessor

_posthog_logger_provider: LoggerProvider | None = None
posthog_log = logging.getLogger("crolyo.posthog")


def configure_logging(level: str = "INFO") -> None:
    """JSON logs to stdout (CloudWatch-friendly). Log ids and counts, never content."""
    logging.basicConfig(format="%(message)s", stream=sys.stdout, level=level.upper())
    structlog.configure(
        processors=[
            structlog.contextvars.merge_contextvars,
            structlog.processors.add_log_level,
            structlog.processors.TimeStamper(fmt="iso", key="timestamp"),
            structlog.processors.format_exc_info,
            structlog.processors.JSONRenderer(),
        ],
        wrapper_class=structlog.make_filtering_bound_logger(logging.getLevelName(level.upper())),
        logger_factory=structlog.PrintLoggerFactory(file=sys.stdout),
        cache_logger_on_first_use=True,
    )


def configure_posthog_logging(api_key: str | None, host: str | None) -> None:
    """Export only purpose-written worker logs through an isolated OTel logger."""
    global _posthog_logger_provider

    if not api_key or not host:
        environment = os.getenv("NODE_ENV", os.getenv("ENVIRONMENT", "development"))
        if environment != "production":
            missing_variable = "POSTHOG_HOST" if api_key else "POSTHOG_API_KEY"
            print(
                f"{missing_variable} variable required by PostHog is missing or un-configured, "
                "this causes events to be silently missed. This error stops appearing once "
                f"{missing_variable} is configured",
                file=sys.stderr,
            )
        return

    provider = LoggerProvider()
    provider.add_log_record_processor(
        BatchLogRecordProcessor(
            OTLPLogExporter(
                endpoint=f"{host.rstrip('/')}/i/v1/logs",
                headers={"Authorization": f"Bearer {api_key}"},
            ),
            export_timeout_millis=3_000,
        )
    )
    posthog_log.addHandler(LoggingHandler(logger_provider=provider))
    posthog_log.setLevel(logging.INFO)
    posthog_log.propagate = False
    _posthog_logger_provider = provider


def shutdown_posthog_logging() -> None:
    if _posthog_logger_provider is None:
        return
    try:
        _posthog_logger_provider.force_flush(timeout_millis=3_000)
        _posthog_logger_provider.shutdown()
    except Exception as error:
        log.warning("posthog.logging.shutdown_failed", error=type(error).__name__)


log = structlog.get_logger()
