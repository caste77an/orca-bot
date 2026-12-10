// A bot's work folders: one folder workspace in the hidden Bots group per folder of the owner's it works in.
import { stat } from 'node:fs/promises'
import path from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { type BotStore, requireBotStore } from './bot-controller-store'
import { botsRootFolder, isBotsProjectGroup } from './bot-home'
import { botsHomeCreateInput, type BotsHomeCreateInput, type HomeStore } from './bot-home-workspace'
import { checkBotWorkFolderPath } from './bot-work-folder-path'

const MAX_WORK_FOLDERS = 64

type WorkFolderOwner = Pick<Bot, 'id' | 'folderWorkspaceId' | 'workFolderWorkspaceIds'>

export type BotWorkFolderDeps = {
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

/** The bot's workspace for `folderPath`, made the first time it works there. Only the bot's own
 *  records are reused: another bot's, or one the owner made, keeps its own lineage. */
export async function ensureBotWorkFolder(
  deps: BotWorkFolderDeps,
  bot: Bot,
  folderPath: string
): Promise<string> {
  const checked = checkBotWorkFolderPath({ folderPath, botsRoot: deps.botsRoot(), pathApi: path })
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
    const listed = (deps.savedBot(bot.id) ?? bot).workFolderWorkspaceIds ?? []
    const target = path.resolve(folderPath)
    const existing = deps
      .folderWorkspaces()
      .find((entry) => listed.includes(entry.id) && path.resolve(entry.folderPath) === target)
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

/** The bot's work-folder list with `add`; throws folder_claimed for any bot's home or another bot's
 *  work folder, folder_limit when even dropping records that are gone leaves no room. */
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
    bots.some(
      (entry) =>
        entry.folderWorkspaceId === add ||
        (entry.id !== bot.id && entry.workFolderWorkspaceIds?.includes(add))
    )
  ) {
    throw new Error('folder_claimed')
  }
  let next = [...listed, add]
  if (next.length > MAX_WORK_FOLDERS) {
    next = next.filter((id) => id === add || liveFolderWorkspaceIds.has(id))
  }
  if (next.length > MAX_WORK_FOLDERS) {
    throw new Error('folder_limit')
  }
  return next
}

/** The work-folder records a bot's delete may remove: ones in the Bots group that no other bot
 *  has as its home or work folder. */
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
