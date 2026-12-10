import type { Bot, BotNotifications } from './bot-types'
import type { agentSessionAttentionNews } from './agent-session/view/agent-session-attention'
import { botOfHomeWorkspace } from './bots/bot-homes'

type AttentionNews = NonNullable<ReturnType<typeof agentSessionAttentionNews>>

/** Which of a bot's notification switches covers this news. */
export function botNotificationFor(news: AttentionNews): keyof BotNotifications {
  if (news.agentState === 'blocked') {
    return 'needsPermission'
  }
  return news.outcome === 'success' ? 'taskComplete' : 'couldNotFinish'
}

/** A bot's switch off silences that news from its home or a work folder: no unread, banner, sound or push. */
export function isBotAttentionSilenced(
  bots: readonly Pick<Bot, 'folderWorkspaceId' | 'workFolderWorkspaceIds' | 'notifications'>[],
  workspaceId: string,
  news: AttentionNews
): boolean {
  const bot = botOfHomeWorkspace(bots, workspaceId)
  return bot !== null && !bot.notifications[botNotificationFor(news)]
}
