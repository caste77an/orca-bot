// Which workspace a bot conversation lives in: its home, or one of its work folders.
import type { Bot } from '../../shared/bot-types'
import { isBotWorkFolder } from '../../shared/bots/bot-homes'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'

type BotWorkspaces = Pick<Bot, 'folderWorkspaceId' | 'workFolderWorkspaceIds'>

/** The work folder's key when the conversation is in one of this bot's, else the home's. */
export function botSessionWorkspaceKey(
  bot: BotWorkspaces,
  sessionWorkspaceId: string | null | undefined
): string {
  return sessionWorkspaceId && isBotWorkFolder(bot, sessionWorkspaceId)
    ? sessionWorkspaceId
    : folderWorkspaceKey(bot.folderWorkspaceId)
}

/** The selector a new conversation starts by: the bot's own work folder when named, else its home. */
export function botSessionSelector(
  bot: BotWorkspaces,
  workFolderWorkspaceId: string | undefined
): string {
  if (
    workFolderWorkspaceId !== undefined &&
    !bot.workFolderWorkspaceIds?.includes(workFolderWorkspaceId)
  ) {
    throw new Error('folder_not_owned')
  }
  return `id:${folderWorkspaceKey(workFolderWorkspaceId ?? bot.folderWorkspaceId)}`
}
