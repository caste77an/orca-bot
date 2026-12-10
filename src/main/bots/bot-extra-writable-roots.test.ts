import { describe, expect, it } from 'vitest'
import { botExtraWritableRoots } from './bot-extra-writable-roots'

const bot = { folderWorkspaceId: 'home-a', workFolderWorkspaceIds: ['project-1'] }
const otherBot = { folderWorkspaceId: 'home-b', workFolderWorkspaceIds: ['project-2'] }

function roots(input: Omit<Parameters<typeof botExtraWritableRoots>[0], 'home'>) {
  const asked: string[] = []
  const result = botExtraWritableRoots({
    ...input,
    home: () => {
      asked.push('home')
      return '/bots/a'
    }
  })
  return { result, asked }
}

describe('botExtraWritableRoots', () => {
  it("adds only the bot's own home in one of its work folders", () => {
    expect(roots({ bot, workspaceId: 'folder:project-1' })).toEqual({
      result: ['/bots/a'],
      asked: ['home']
    })
  })

  it('adds nothing in the bot’s own home', () => {
    expect(roots({ bot, workspaceId: 'folder:home-a' })).toEqual({ result: [], asked: [] })
  })

  it('adds nothing without a bot or a workspace', () => {
    expect(roots({ bot: null, workspaceId: 'folder:project-1' })).toEqual({
      result: [],
      asked: []
    })
    expect(roots({ bot, workspaceId: null })).toEqual({ result: [], asked: [] })
  })

  it("adds nothing in another bot's home or work folder", () => {
    expect(roots({ bot, workspaceId: 'folder:project-2' })).toEqual({ result: [], asked: [] })
    expect(roots({ bot, workspaceId: 'folder:home-b' })).toEqual({ result: [], asked: [] })
    expect(roots({ bot: otherBot, workspaceId: 'folder:project-1' })).toEqual({
      result: [],
      asked: []
    })
  })
})
