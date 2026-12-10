// Whether a chat or caller lives in a bot's home or work folder: it is that bot's own conversation.
import type { Bot } from '../../shared/bot-types'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'

/** The bot whose home or work folder holds this place, if any. */
export function botOfHome<B extends Pick<Bot, 'folderWorkspaceId' | 'workFolderWorkspaceIds'>>(
  bots: { list: () => readonly B[] } | undefined,
  place: { workspaceId: string } | undefined
): B | undefined {
  return place
    ? (botOfHomeWorkspace(bots?.list() ?? [], place.workspaceId) ?? undefined)
    : undefined
}

export function isInBotHome(
  bots:
    | { list: () => readonly Pick<Bot, 'folderWorkspaceId' | 'workFolderWorkspaceIds'>[] }
    | undefined,
  place: { workspaceId: string } | undefined
): boolean {
  return botOfHome(bots, place) !== undefined
}
