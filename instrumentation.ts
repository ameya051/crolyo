import { SeverityNumber } from "@opentelemetry/api-logs";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";

const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
const host = process.env.NEXT_PUBLIC_POSTHOG_HOST;

export const loggerProvider = key && host
  ? new LoggerProvider({
      resource: resourceFromAttributes({ "service.name": "crolyo-nextjs" }),
      processors: [
        new BatchLogRecordProcessor({
          exporter: new OTLPLogExporter({
            url: `${host.replace(/\/$/, "")}/i/v1/logs`,
            headers: {
              Authorization: `Bearer ${key}`,
              "Content-Type": "application/json",
            },
          }),
        }),
      ],
    })
  : null;

const posthogLogger = loggerProvider?.getLogger("crolyo.posthog");

if (!loggerProvider && process.env.NODE_ENV !== "production") {
  const missingVariable = key ? "NEXT_PUBLIC_POSTHOG_HOST" : "NEXT_PUBLIC_POSTHOG_KEY";
  console.warn(
    `${missingVariable} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missingVariable} is configured`
  );
}

export function register() {
  // This exporter is deliberately isolated from the app's existing loggers.
  // Logs emitted below are the only application lines exported to PostHog.
}

export function logPosthog(message: string, attributes: Record<string, string | boolean | number> = {}) {
  posthogLogger?.emit({
    body: message,
    severityNumber: SeverityNumber.INFO,
    attributes,
  });
}

export async function flushPosthogLogs(): Promise<void> {
  await loggerProvider?.forceFlush().catch(() => undefined);
}
