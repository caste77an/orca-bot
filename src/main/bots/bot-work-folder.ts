// A bot's work folders: one folder workspace in the hidden Bots group per folder of the owner's it works in.
import { stat } from 'node:fs/promises'
import path from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { BOT_MAX_WORK_FOLDERS } from '../../shared/bots/bot-record-schemas'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { normalizeRuntimePathForLocalPlatform } from '../../shared/file-access/cross-platform-path'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { type BotStore, requireBotStore } from './bot-controller-store'
import { botsRootFolder, isBotsProjectGroup } from './bot-home'
import { botsHomeCreateInput, type BotsHomeCreateInput, type HomeStore } from './bot-home-workspace'
import { checkBotWorkFolderPath } from './bot-work-folder-path'

type WorkFolderOwner = Pick<Bot, 'id' | 'folderWorkspaceId' | 'workFolderWorkspaceIds'>

export type BotWorkFolderDeps = {
  /** Picks how folder paths compare: macOS folds Unicode forms, Windows folds path syntax. */
  platform: NodeJS.Platform
  botsRoot: () => string
  isDirectory: (path: string) => Promise<boolean>
  folderWorkspaces: () => readonly Pick<FolderWorkspace, 'id' | 'folderPath' | 'connectionId'>[]
  /** Finds the hidden Bots group, as a home's create input does. */
  homeStore: () => HomeStore
  /** The bot as saved now; undefined once it is gone. */
  savedBot: (botId: string) => Pick<Bot, 'workFolderWorkspaceIds'> | undefined
  createFolderWorkspace: (input: BotsHomeCreateInput) => Promise<FolderWorkspace>
  /** Takes back a record this call made when the bot could not keep it. */
  deleteFolderWorkspace: (folderWorkspaceId: string) => Promise<unknown>
  addWorkFolder: (botId: string, folderWorkspaceId: string) => Promise<void>
}

const workFolderQueues = new Map<string, Promise<void>>()

/** The bot's own workspace for `folderPath`, made on first use; another bot's or the owner's is never adopted. */
export async function ensureBotWorkFolder(
  deps: BotWorkFolderDeps,
  bot: Bot,
  folderPath: string
): Promise<string> {
  const checked = checkBotWorkFolderPath({
    folderPath,
    botsRoot: deps.botsRoot(),
    pathApi: path,
    platform: deps.platform
  })
  if (!checked.ok) {
    throw new Error(
      checked.reason === 'not-absolute' ? 'folder_not_absolute' : 'folder_inside_bots_root'
    )
  }
  if (!(await deps.isDirectory(folderPath))) {
    throw new Error('folder_not_found')
  }
  return runKeyedSerializedOperation(workFolderQueues, bot.id, async () => {
    // Read again in the queue: an earlier call may have added this folder since `bot` was read.
    const saved = deps.savedBot(bot.id)
    if (!saved) {
      throw new Error('bot_not_found')
    }
    const listed = saved.workFolderWorkspaceIds ?? []
    // Comparison keys only: the record keeps the path exactly as given.
    const key = (value: string) =>
      normalizeRuntimePathForLocalPlatform(path.resolve(value), deps.platform)
    const target = path.resolve(folderPath)
    const targetKey = key(folderPath)
    const existing = deps
      .folderWorkspaces()
      .find((entry) => listed.includes(entry.id) && key(entry.folderPath) === targetKey)
    if (existing) {
      if (existing.connectionId) {
        throw new Error('folder_not_local')
      }
      return existing.id
    }
    const workspace = await deps.createFolderWorkspace(
      botsHomeCreateInput(deps.homeStore(), deps.botsRoot(), {
        name: path.basename(target) || target,
        folderPath,
        agent: bot.agent
      })
    )
    try {
      await deps.addWorkFolder(bot.id, workspace.id)
    } catch (error) {
      await deps.deleteFolderWorkspace(workspace.id).catch((cleanup: unknown) => {
        console.warn('[bots] could not remove an unkept work folder workspace', cleanup)
      })
      throw error
    }
    return workspace.id
  })
}

/** The list with `add`; folder_claimed for any bot's home or another's work folder, else folder_limit when full. */
export function nextBotWorkFolderIds(input: {
  bot: WorkFolderOwner
  bots: readonly WorkFolderOwner[]
  liveFolderWorkspaceIds: ReadonlySet<string>
  add: string
}): string[] {
  const { bot, bots, liveFolderWorkspaceIds, add } = input
  const listed = bot.workFolderWorkspaceIds ?? []
  if (listed.includes(add)) {
    return [...listed]
  }
  if (
    add === bot.folderWorkspaceId ||
    bots.some(
      (entry) =>
        entry.folderWorkspaceId === add ||
        (entry.id !== bot.id && entry.workFolderWorkspaceIds?.includes(add))
    )
  ) {
    throw new Error('folder_claimed')
  }
  let next = [...listed, add]
  if (next.length > BOT_MAX_WORK_FOLDERS) {
    next = next.filter((id) => id === add || liveFolderWorkspaceIds.has(id))
  }
  if (next.length > BOT_MAX_WORK_FOLDERS) {
    throw new Error('folder_limit')
  }
  return next
}

/** Work-folder records a bot's delete may remove: in the Bots group, and no other bot's home or work folder. */
export function removableBotWorkFolders(
  store: Pick<
    BotStore,
    'getBots' | 'getBotsIncludingPending' | 'getFolderWorkspaces' | 'getProjectGroups'
  >,
  bot: WorkFolderOwner,
  botsRoot: string
): string[] {
  const claimed = new Set(
    (store.getBotsIncludingPending?.() ?? store.getBots()).flatMap((entry) =>
      entry.id === bot.id ? [] : [entry.folderWorkspaceId, ...(entry.workFolderWorkspaceIds ?? [])]
    )
  )
  const botsGroups = new Set(
    store
      .getProjectGroups()
      .filter((group) => isBotsProjectGroup(group, botsRoot))
      .map((group) => group.id)
  )
  const records = store.getFolderWorkspaces()
  return [...new Set(bot.workFolderWorkspaceIds ?? [])].filter(
    (id) =>
      !claimed.has(id) &&
      records.some((record) => record.id === id && botsGroups.has(record.projectGroupId))
  )
}

export function runtimeBotWorkFolders(runtime: OrcaRuntimeService): BotWorkFolderDeps {
  const store = () => requireBotStore(runtime.requireStore())
  return {
    platform: process.platform,
    botsRoot: () => botsRootFolder(),
    isDirectory: (folderPath) =>
      stat(folderPath).then(
        (entry) => entry.isDirectory(),
        () => false
      ),
    folderWorkspaces: () => store().getFolderWorkspaces(),
    homeStore: store,
    savedBot: (botId) => runtime.bots.list().find((entry) => entry.id === botId),
    // The same create a bot's home goes through.
    createFolderWorkspace: async (input) =>
      (await runtime.createFolderWorkspace(input)).folderWorkspace,
    deleteFolderWorkspace: (folderWorkspaceId) => runtime.deleteFolderWorkspace(folderWorkspaceId),
    addWorkFolder: async (botId, folderWorkspaceId) => {
      await runtime.bots.update(botId, (bot) => {
        if (bot.workFolderWorkspaceIds?.includes(folderWorkspaceId)) {
          return null
        }
        const current = store()
        return {
          workFolderWorkspaceIds: nextBotWorkFolderIds({
            bot,
            bots: current.getBotsIncludingPending?.() ?? current.getBots(),
            liveFolderWorkspaceIds: new Set(current.getFolderWorkspaces().map((entry) => entry.id)),
            add: folderWorkspaceId
          })
        }
      })
    }
  }
}
