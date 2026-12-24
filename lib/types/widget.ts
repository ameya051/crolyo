import type { ConversationMode, EscalationReason, MessageSenderType } from "./enums"

/** A connected workspace, with its encrypted bot token. Server-side only. */
export type SlackConnectionRef = {
  id: string
  bot_token: string
}

export type WidgetSite = {
  id: string
  name: string
  primary_color: string
  welcome_message: string
  allowed_domains: string[]
  slack_connection: SlackConnectionRef | null
  slack_channel_id: string | null
  ai_agent_enabled: boolean
  ai_agent_instructions: string
}

export type WidgetConversation = {
  id: string
  site_id: string
  /** Where the thread was created, which can differ from the site's current channel. */
  slack_connection: SlackConnectionRef | null
  slack_channel_id: string | null
  slack_thread_ts: string | null
  mode: ConversationMode
  escalation_reason: EscalationReason | null
  escalation_summary: string | null
}

export type WidgetMessage = {
  id: string
  senderType: MessageSenderType
  content: string
  createdAt: string
}

/** One visible action of an AI turn, shown in the widget's typing bubble. */
export type AgentStatusStep =
  | { id: string; kind: "search"; state: "active"; query: string }
  | { id: string; kind: "search"; state: "done"; query: string; count: number }
  | { id: string; kind: "handoff"; state: "active" }

/** Payload of the `status` broadcast. */
export type AgentStatusPayload = {
  /** The turn's reply stream: the same id as its deltas and saved answer. */
  stream_id: string
  seq: number
  /** Every step so far, so a dropped broadcast is repaired by the next one. */
  steps: AgentStatusStep[]
  /** Label of the latest step, for cached widgets that predate `steps`. */
  text: string
}
