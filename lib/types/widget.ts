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
