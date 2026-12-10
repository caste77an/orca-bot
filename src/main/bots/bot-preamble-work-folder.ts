// A bot chat in a folder its owner picked: that folder is their project, and the bot's own files stay in its home.
import { posix, win32 } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { isBotWorkFolder } from '../../shared/bots/bot-homes'
import { normalizeRuntimePathForLocalPlatform } from '../../shared/file-access/cross-platform-path'
import { quotePowerShellLiteral } from '../../shared/shell/launch/powershell-native-argument'
import { quotePosixShell } from '../../shared/shell/launch/shell-argument-quoting'

const pathApi = (platform: NodeJS.Platform) => (platform === 'win32' ? win32 : posix)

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

// A relative `memory/…`, `skills/…`, `MEMORY.md` or `SOUL.md` in Orca's own text, not one inside a path.
const BOT_FILE_MENTION =
  /(?<![\w./\\-])(?:(memory|skills)\/((?:[\w<>.-]+\/)*[\w<>.-]*)|(MEMORY|SOUL)\.md(?!\w))/g

/** Orca's text with the memory search command and every bot file it names relatively in the home. */
function withHomePaths(
  text: string,
  home: string,
  memorySearch: string,
  platform: NodeJS.Platform
): string {
  const api = pathApi(platform)
  const quote = platform === 'win32' ? quotePowerShellLiteral : quotePosixShell
  // Quoted: a home path can hold spaces or Korean letters, and the agent runs the command as written.
  const homeSearch = memorySearch.replace(/(?<=^|\s)memory\/?(?=\s|$)/, () =>
    quote(api.join(home, 'memory'))
  )
  const convert = (part: string) =>
    part.replace(BOT_FILE_MENTION, (_, folder?: string, rest?: string, file?: string) =>
      file
        ? api.join(home, `${file}.md`)
        : `${api.join(home, folder ?? '')}${api.sep}${(rest ?? '').replaceAll('/', api.sep)}`
    )
  // The inserted command is already in the home: converting around it keeps its path from being read again.
  return text.split(memorySearch).map(convert).join(homeSearch)
}

/** A work folder chat's Tools and Rules: the bot's files named in its home, and no hand-off to a
 *  worker, since its work is done in the folder. */
export function botWorkFolderSections(
  sections: { tools: string; rules: string },
  place: BotWorkFolderPlace,
  /** The Rules' memory search, which names memory/ relatively. */
  memorySearch: string,
  platform: NodeJS.Platform = process.platform
): { tools: string; rules: string; block: string } {
  const homed = (text: string) => withHomePaths(text, place.home, memorySearch, platform)
  const kept = sections.rules
    .split('\n')
    .filter((line) => !line.startsWith(BOT_WORKER_HANDOFF_RULE_PREFIX))
  const tools = homed(sections.tools)
  const rules = [homed(kept.join('\n')), ...botWorkFolderRules(place)].join('\n')
  return { tools, rules, block: `${tools}\n\n${rules}` }
}

/** A bot file as a turn's text names it: relatively when the agent runs in the home, else by full path. */
export function botHomePathShown(
  where: { home: string; cwd: string; platform?: NodeJS.Platform },
  relative: 'memory/' | 'MEMORY.md'
): string {
  const platform = where.platform ?? process.platform
  const api = pathApi(platform)
  const key = (value: string) => normalizeRuntimePathForLocalPlatform(api.resolve(value), platform)
  return key(where.cwd) === key(where.home) ? relative : api.join(where.home, relative)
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
  const api = pathApi(platform)
  // Comparison keys only: the macOS picker's NFD and an agent's NFC name the same file.
  const key = (value: string) => normalizeRuntimePathForLocalPlatform(value, platform)
  return key(api.resolve(where.cwd, path)) === key(api.resolve(where.home, name))
}
