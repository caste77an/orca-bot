// What a new chat in a bot's Home starts with.
import type { BotConversationActsFor } from '../runtime/orchestration/db/bot-requests/bot-conversation-acts-for-store'
import type { InProcessCreateOptions } from '../native-chat/agent-session-wire/acquisition/structured-agent-session-create-options'
import type { BotRunFields } from './bot-run-message-body'
// With the field it checks, so a start takes both in one import.
export { botWorkFolderSelector } from './bot-session-workspace'

export type BotSessionStart = {
  sessionId?: string
  message?: { text: string; clientMessageId: string; run?: BotRunFields }
  /** Background work that cancels instead of installing the host once it is shutting down. */
  refuseDuringShutdown?: true
  /** One of the bot's work folders to start in instead of its home. */
  workFolderWorkspaceId?: string
} & (
  | {
      background: true
      /** Whom the conversation acts for, recorded before it starts; unrecorded, its first message says. */
      actsFor?: BotConversationActsFor
    }
  // A chat with a tab names whom it acts for before it starts, which names whose tab it is.
  | { background?: undefined; actsFor: BotConversationActsFor }
) &
  InProcessCreateOptions
