import { setTimeout as sleep } from "node:timers/promises";

import type { AgentChatModel } from "@/lib/agent/model";

/**
 * Dev-only fault injection for exercising the failure paths by hand.
 * Set AGENT_FAULT to one of the values below. Ignored in production.
 *
 * - model_error_once: the first model call fails (should be retried).
 * - model_error_always: every model call fails (should hand off).
 * - slow_model: every model call stalls before its first chunk.
 * - error_mid_stream: the model call fails after reply text has started.
 * - crash: the turn throws without handing off (simulates a killed function).
 * - hang: the turn never finishes and ignores its own timeouts.
 */
const AGENT_FAULTS = [
  "model_error_once",
  "model_error_always",
  "slow_model",
  "error_mid_stream",
  "crash",
  "hang",
] as const;

export type AgentFault = (typeof AGENT_FAULTS)[number];

export function activeFault(): AgentFault | null {
  if (process.env.NODE_ENV === "production") return null;
  const value = process.env.AGENT_FAULT?.trim();
  return (AGENT_FAULTS as readonly string[]).includes(value ?? "") ? (value as AgentFault) : null;
}

/** An injected model failure. Retryable, like a 5xx from the provider. */
export class InjectedModelError extends Error {
  readonly status = 503;
  constructor(fault: AgentFault) {
    super(`Injected fault: ${fault}`);
    this.name = "InjectedModelError";
  }
}

/** Simulates the function being killed: the turn must not hand off itself. */
export class InjectedCrash extends Error {
  constructor() {
    super("Injected fault: crash");
    this.name = "InjectedCrash";
  }
}

/** Model chunks before `error_mid_stream` fails: by then reply text has streamed. */
const MID_STREAM_ERROR_AFTER_CHUNKS = 8;
/** `slow_model` stalls longer than any per-call first-chunk limit. */
const SLOW_MODEL_STALL_MS = 60_000;

/**
 * Wraps the agent model so the model faults happen at the dependency seam,
 * leaving the graph free of fault branches. Create one wrapper per turn:
 * `model_error_once` counts calls on it.
 */
export function withModelFault(model: AgentChatModel, fault: AgentFault | null): AgentChatModel {
  if (fault !== "model_error_once" && fault !== "model_error_always" && fault !== "slow_model" && fault !== "error_mid_stream") {
    return model;
  }
  let calls = 0;
  const stream: AgentChatModel["stream"] = async (input, options) => {
    calls += 1;
    if (fault === "model_error_always" || (fault === "model_error_once" && calls === 1)) {
      throw new InjectedModelError(fault);
    }
    if (fault === "slow_model") await sleep(SLOW_MODEL_STALL_MS, undefined, { signal: options?.signal });
    const inner = await model.stream(input, options);
    if (fault !== "error_mid_stream") return inner;
    return (async function* () {
      let chunks = 0;
      for await (const chunk of inner) {
        yield chunk;
        if (++chunks >= MID_STREAM_ERROR_AFTER_CHUNKS) throw new InjectedModelError(fault);
      }
    })() as unknown as Awaited<ReturnType<AgentChatModel["stream"]>>;
  };
  return { stream } as unknown as AgentChatModel;
}
