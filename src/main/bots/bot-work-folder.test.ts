import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../shared/project/groups/project-group-types'
import {
  partialRuntimeStore,
  storeFolderWorkspace
} from '../runtime/construction/test-context/runtime-store-partial-fixture'
import { makeTestBot } from './bot.test-fixture'
import { BotController } from './bot-controller'
import { localBotHomeFilesystem } from './bot-home'
import {
  type BotWorkFolderDeps,
  ensureBotWorkFolder,
  nextBotWorkFolderIds
} from './bot-work-folder'
import { checkBotWorkFolderPath } from './bot-work-folder-path'

const tempDirs: string[] = []
const mkTemp = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  tempDirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
})

const botsGroup = (parentPath: string): ProjectGroup => ({
  id: 'pg-bots',
  name: 'Bots',
  parentPath,
  parentGroupId: null,
  createdFrom: 'manual',
  tabOrder: 0,
  isCollapsed: false,
  color: null,
  createdAt: 0,
  updatedAt: 0
})

function botFixture(overrides: Partial<Bot>): Bot {
  return makeTestBot({ folderWorkspaceId: 'home-ws', ...overrides })
}

function workFolderDeps(options: {
  folderWorkspaces?: Pick<FolderWorkspace, 'id' | 'folderPath' | 'connectionId'>[]
  isDirectory?: boolean
  onCreate?: (folderPath: string) => void
}): BotWorkFolderDeps {
  const group = botsGroup('/Users/kim/.orca/bots')
  return {
    botsRoot: () => '/Users/kim/.orca/bots',
    isDirectory: async () => options.isDirectory ?? true,
    folderWorkspaces: () => options.folderWorkspaces ?? [],
    homeStore: () => ({ getProjectGroups: () => [group], createProjectGroup: () => group }),
    savedBot: () => undefined,
    createFolderWorkspace: async (input) => {
      options.onCreate?.(input.folderPath)
      return storeFolderWorkspace({
        id: 'work-new',
        projectGroupId: input.projectGroupId,
        folderPath: input.folderPath
      })
    },
    deleteFolderWorkspace: async () => undefined,
    addWorkFolder: async () => undefined
  }
}

describe('checkBotWorkFolderPath', () => {
  it('refuses relative paths and anything inside the bots root', () => {
    const base = { botsRoot: '/Users/kim/.orca/bots', pathApi: posix }
    expect(checkBotWorkFolderPath({ ...base, folderPath: 'shop' })).toEqual({
      ok: false,
      reason: 'not-absolute'
    })
    expect(checkBotWorkFolderPath({ ...base, folderPath: '/Users/kim/.orca/bots' })).toEqual({
      ok: false,
      reason: 'inside-bots-root'
    })
    expect(
      checkBotWorkFolderPath({ ...base, folderPath: '/Users/kim/work/../.orca/bots/dev' })
    ).toEqual({ ok: false, reason: 'inside-bots-root' })
  })

  it('accepts Korean, spaced and Windows drive paths unchanged', () => {
    expect(
      checkBotWorkFolderPath({
        botsRoot: '/Users/kim/.orca/bots',
        pathApi: posix,
        folderPath: '/Users/kim/내 문서/쇼핑몰 프로젝트'
      })
    ).toEqual({ ok: true, folderPath: '/Users/kim/내 문서/쇼핑몰 프로젝트' })
    expect(
      checkBotWorkFolderPath({
        botsRoot: 'C:\\Users\\kim\\.orca\\bots',
        pathApi: win32,
        folderPath: 'D:\\작업\\shop site'
      })
    ).toEqual({ ok: true, folderPath: 'D:\\작업\\shop site' })
  })
})

describe('ensureBotWorkFolder', () => {
  it('reuses the bot’s workspace for a folder it already works in', async () => {
    const created: string[] = []
    const deps = workFolderDeps({
      folderWorkspaces: [{ id: 'work-1', folderPath: '/p/shop', connectionId: null }],
      onCreate: (path) => created.push(path)
    })
    const bot = botFixture({ workFolderWorkspaceIds: ['work-1'] })
    expect(await ensureBotWorkFolder(deps, bot, '/p/shop')).toBe('work-1')
    expect(created).toEqual([])
  })

  it('makes its own workspace when only another bot works in that folder', async () => {
    const created: string[] = []
    const deps = workFolderDeps({
      folderWorkspaces: [{ id: 'work-1', folderPath: '/p/shop', connectionId: null }],
      onCreate: (path) => created.push(path)
    })
    await ensureBotWorkFolder(deps, botFixture({ workFolderWorkspaceIds: [] }), '/p/shop')
    expect(created).toEqual(['/p/shop'])
  })

  it('refuses a folder that does not exist', async () => {
    const deps = workFolderDeps({ isDirectory: false })
    await expect(ensureBotWorkFolder(deps, botFixture({}), '/p/gone')).rejects.toThrow(
      'folder_not_found'
    )
  })
})

describe('nextBotWorkFolderIds', () => {
  it('adds once, refuses claimed folders and makes room only from records that are gone', () => {
    const other = { id: 'bot-2', folderWorkspaceId: 'home-2', workFolderWorkspaceIds: ['w-other'] }
    const bot = { id: 'bot-1', folderWorkspaceId: 'home-1', workFolderWorkspaceIds: ['w-a', 'w-b'] }
    const live = new Set(['w-a', 'w-b', 'w-other', 'home-1', 'home-2'])
    expect(
      nextBotWorkFolderIds({ bot, bots: [bot, other], liveFolderWorkspaceIds: live, add: 'w-b' })
    ).toEqual(['w-a', 'w-b'])
    expect(() =>
      nextBotWorkFolderIds({ bot, bots: [bot, other], liveFolderWorkspaceIds: live, add: 'home-2' })
    ).toThrow('folder_claimed')

    const full = Array.from({ length: 64 }, (_, index) => `w-${index}`)
    const fullBot = { ...bot, workFolderWorkspaceIds: full }
    expect(() =>
      nextBotWorkFolderIds({
        bot: fullBot,
        bots: [fullBot],
        liveFolderWorkspaceIds: new Set([...full, 'w-new']),
        add: 'w-new'
      })
    ).toThrow('folder_limit')
    const next = nextBotWorkFolderIds({
      bot: fullBot,
      bots: [fullBot],
      liveFolderWorkspaceIds: new Set(full.filter((id) => id !== 'w-3' && id !== 'w-40')),
      add: 'w-new'
    })
    expect(next).toHaveLength(63)
    expect(next.at(-1)).toBe('w-new')
    expect(next.slice(0, 4)).toEqual(['w-0', 'w-1', 'w-2', 'w-4'])
    expect(next.filter((id) => id === 'w-3' || id === 'w-40')).toEqual([])
  })
})

describe('deleting a bot that has a work folder', () => {
  it('removes the home from disk and leaves the user’s project folder untouched', async () => {
    const botsRoot = mkTemp('orca-bots-root-')
    const homeFolder = join(botsRoot, 'reviewer')
    mkdirSync(homeFolder)
    writeFileSync(join(homeFolder, 'bot.json'), '{"id":"bot-1"}')
    const projectFolder = mkTemp('orca-user-project-')
    writeFileSync(join(projectFolder, 'note.txt'), 'keep me\n')

    const group = botsGroup(botsRoot)
    let bots = [botFixture({ folder: 'reviewer', workFolderWorkspaceIds: ['work-1'] })]
    let records = [
      storeFolderWorkspace({ id: 'home-ws', projectGroupId: group.id, folderPath: homeFolder }),
      storeFolderWorkspace({ id: 'work-1', projectGroupId: group.id, folderPath: projectFolder })
    ]
    const deletedWorkspaceRecordIds: string[] = []
    const store = partialRuntimeStore({
      getBots: () => bots,
      saveBot: () => undefined,
      removeBot: (removed) => {
        bots = bots.filter((entry) => entry.id !== removed.id)
        return true
      },
      getProjectGroups: () => [group],
      createProjectGroup: () => group,
      getFolderWorkspaces: () => records,
      updateFolderWorkspace: () => null
    })
    const controller = new BotController({
      getStore: () => store,
      notifyBotsWritten: () => undefined,
      createFolderWorkspace: () => Promise.reject(new Error('not used')),
      // As the runtime's record delete: the row goes, the disk is never touched.
      deleteFolderWorkspace: async (id) => {
        deletedWorkspaceRecordIds.push(id)
        records = records.filter((entry) => entry.id !== id)
      },
      deleteBotAutomations: async () => undefined,
      botsRoot: () => botsRoot,
      slackIconsRoot: () => join(botsRoot, 'slack-icons'),
      filesystem: localBotHomeFilesystem
    })

    await controller.delete({ botId: 'bot-1', deleteFolder: true })

    expect(existsSync(homeFolder)).toBe(false)
    expect(readFileSync(join(projectFolder, 'note.txt'), 'utf8')).toBe('keep me\n')
    expect(deletedWorkspaceRecordIds).toEqual(['home-ws', 'work-1'])
  })
})
