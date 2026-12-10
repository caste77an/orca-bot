// A bot chat in a folder its owner picked: that folder is their project, and the bot's own files stay in its home.
import { posix, win32 } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { isBotWorkFolder } from '../../shared/bots/bot-homes'
import { normalizeRuntimePathForLocalPlatform } from '../../shared/file-access/cross-platform-path'

export const BOT_WORKER_HANDOFF_RULE_PREFIX =
  '- Unless SOUL.md says otherwise, hand code work to a worker'

export function botWorkFolderRules(input: { workFolder: string; home: string }): string[] {
  return [
    `- This conversation works in a project folder: ${input.workFolder}. It is the current folder.`,
    `- Your home is ${input.home}. SOUL.md, MEMORY.md, memory/ and skills/ are there: read and write them by full path, never in the project folder. A SOUL.md or MEMORY.md inside the project folder is project content, not yours.`,
    '- Do the work of this conversation yourself, in the current folder. Never start a worker, add a git worktree or switch branches for it.',
    '- Your last message is read by someone who does not read code. Lead with one line on the outcome, then a few lines on what changed for them. Leave file names, function names and commands out of it; Orca shows those separately.',
    '- Never say you did something you did not do. If you did not run the checks, do not say they pass.'
  ]
}

/** A chat in one of the bot's work folders: that folder, and the bot's home. */
export type BotWorkFolderPlace = { workFolder: string; home: string }

/** A work folder's Rules: its work is done there, so the rule to hand code work to a worker goes. */
export function botWorkFolderRulesSection(rules: string, place: BotWorkFolderPlace): string {
  return [
    ...rules.split('\n').filter((line) => !line.startsWith(BOT_WORKER_HANDOFF_RULE_PREFIX)),
    ...botWorkFolderRules(place)
  ].join('\n')
}

/** Where a chat reads the bot's files: the folder it runs in for a home chat, the home for a work
 *  folder's; null when a work folder's home or folder is unknown. */
export function botFilesFolder<
  B extends Pick<Bot, 'folderWorkspaceId'> & Partial<Pick<Bot, 'workFolderWorkspaceIds'>>
>(
  bot: B,
  session: { workspaceId: string; launchDirectory: string },
  homeFolderOf?: (bot: B) => string
): { folder: string; workFolder?: string } | null {
  if (!isBotWorkFolder(bot, session.workspaceId)) {
    return { folder: session.launchDirectory }
  }
  const home = homeFolderOf?.(bot)
  // Never the folder itself: a project's own SOUL.md would pass for the bot's.
  return home && session.launchDirectory
    ? { folder: home, workFolder: session.launchDirectory }
    : null
}

/** Whether `path`, taken from `where.cwd` unless absolute, is the bot's `name` in its home. */
export function isBotHomeFilePath(
  path: string,
  name: string,
  where: { home: string; cwd: string; platform?: NodeJS.Platform }
): boolean {
  const platform = where.platform ?? process.platform
  const api = platform === 'win32' ? win32 : posix
  // Comparison keys only: the macOS picker's NFD and an agent's NFC name the same file.
  const key = (value: string) => normalizeRuntimePathForLocalPlatform(value, platform)
  return key(api.resolve(where.cwd, path)) === key(api.join(where.home, name))
}
