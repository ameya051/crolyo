import { z } from "zod";

import { ESCALATION_REASONS } from "@/lib/types";

export const SEARCH_TOOL = "search_knowledge";
export const RESPOND_TOOL = "respond";
export const ESCALATE_TOOL = "escalate_to_human";

export const SearchKnowledgeArgs = z.object({
  query: z.string().describe("A specific search query for the help docs."),
});

// `reply` is the first property so the model generates it first and it can
// be streamed to the visitor while the remaining fields are still pending.
export const RespondArgs = z.object({
  reply: z.string().describe("The message shown to the visitor."),
  risk_level: z.enum(["low", "medium", "high"]),
  used_chunk_ids: z.array(z.string()).describe("Ids of the knowledge entries the reply relied on."),
});

export const EscalateArgs = z.object({
  // agent_error is for turn failures, never chosen by the model.
  reason: z.enum(ESCALATION_REASONS).exclude(["agent_error"]),
  summary: z.string().describe("One or two sentences for the support team describing what the visitor needs."),
  reply: z.string().describe("A short message telling the visitor a teammate will reply in this chat."),
});

export type RespondInput = z.infer<typeof RespondArgs>;
export type EscalateArgsInput = z.infer<typeof EscalateArgs>;

export const AGENT_TOOLS = [
  {
    name: SEARCH_TOOL,
    description:
      "Search the company's help docs again with a different query when the provided <knowledge> doesn't cover the question.",
    schema: SearchKnowledgeArgs,
  },
  {
    name: RESPOND_TOOL,
    description: "Send the final reply to the visitor. Ends the turn.",
    schema: RespondArgs,
  },
  {
    name: ESCALATE_TOOL,
    description: "Hand the chat to a human teammate in Slack. Ends the turn.",
    schema: EscalateArgs,
  },
];
