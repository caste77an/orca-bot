import type { Bot } from '../../shared/bot-types'
import { isBotWorkFolder } from '../../shared/bots/bot-homes'

/** The folders beside its working folder a session may write to: the bot's own home in one of its
 *  work folders, where the agent works in the person's project; nothing for any other session. */
export function botExtraWritableRoots(input: {
  bot: Pick<Bot, 'folderWorkspaceId' | 'workFolderWorkspaceIds'> | null | undefined
  workspaceId: string | null | undefined
  home: () => string
}): string[] {
  const { bot, workspaceId } = input
  return bot && workspaceId && isBotWorkFolder(bot, workspaceId) ? [input.home()] : []
}
