import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type {
  AgentJournalItemBody,
  AgentJournalMessageItem
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { localBotHomeFilesystem } from './bot-home'
import { createBotMemoryRecord } from './bot-memory-record'
import { botRulesBlock, botSessionPreamble } from './bot-preamble'
import { BOT_WORKER_HANDOFF_RULE_PREFIX, botWorkFolderRules } from './bot-preamble-work-folder'
import { botSessionInstructions } from './bot-session-instructions'
import { createBotTurnContext } from './bot-turn-context'
import { TAKEN } from './bot-turn-rules.test-fixture'
import { writesHomeFile } from './bot-turn-source'

const devBot = {
  name: 'Dev',
  agent: 'claude' as const,
  folderWorkspaceId: 'home-dev',
  workFolderWorkspaceIds: ['work-1']
}
const workSession = {
  workspaceId: folderWorkspaceKey('work-1'),
  launchDirectory: '/projects/shop'
}

it('reads SOUL.md and MEMORY.md from the home, never from the work folder', async () => {
  const read: string[] = []
  const fs = {
    readText: async (path: string) => {
      read.push(path)
      return path.startsWith('/homes/dev') ? 'HOME SOUL' : 'PROJECT SOUL'
    }
  }
  const text = await botSessionPreamble([devBot], workSession, fs, undefined, () => '/homes/dev')
  expect(read.length).toBeGreaterThan(0)
  expect(read.every((path) => path.startsWith('/homes/dev'))).toBe(true)
  expect(text).toContain('HOME SOUL')
  expect(text).not.toContain('PROJECT SOUL')
  expect(text).toContain('/projects/shop')
  expect(text).not.toContain(BOT_WORKER_HANDOFF_RULE_PREFIX)
})

it('gives a work folder session no identity when the home is unknown', async () => {
  const fs = { readText: async () => 'PROJECT SOUL' }
  expect(await botSessionPreamble([devBot], workSession, fs)).toBeNull()
})

it('counts an edit as the bot’s own file only inside its home', () => {
  const edit = (path: string): AgentJournalItemBody => ({
    kind: 'diff',
    path,
    patch: { head: '', byteLength: 0, digest: '', truncated: false }
  })
  const inProject = { home: '/homes/dev', cwd: '/projects/shop' }
  expect(writesHomeFile(edit('/projects/shop/MEMORY.md'), 'MEMORY.md', inProject)).toBe(false)
  expect(writesHomeFile(edit('MEMORY.md'), 'MEMORY.md', inProject)).toBe(false)
  expect(writesHomeFile(edit('/homes/dev/MEMORY.md'), 'MEMORY.md', inProject)).toBe(true)
  expect(
    writesHomeFile(edit('MEMORY.md'), 'MEMORY.md', { home: '/homes/dev', cwd: '/homes/dev' })
  ).toBe(true)
  expect(
    writesHomeFile(edit('/homes/개발봇/MEMORY.md'.normalize('NFC')), 'MEMORY.md', {
      home: '/homes/개발봇'.normalize('NFD'),
      cwd: '/projects/shop',
      platform: 'darwin'
    })
  ).toBe(true)
})

it("a work folder chat's turns never read or rewrite the project's SOUL.md or MEMORY.md", async () => {
  const root = mkdtempSync(join(tmpdir(), 'bot-work-folder-'))
  try {
    const botsRoot = join(root, 'bots')
    const home = join(botsRoot, 'dev')
    const project = join(root, 'shop')
    mkdirSync(home, { recursive: true })
    mkdirSync(project)
    writeFileSync(join(home, 'SOUL.md'), 'HOME SOUL\n')
    writeFileSync(join(home, 'MEMORY.md'), '- 2026-12-01 home fact\n')
    writeFileSync(join(project, 'SOUL.md'), 'PROJECT SOUL\n')
    writeFileSync(join(project, 'MEMORY.md'), '- project note\n')
    const fs = localBotHomeFilesystem
    const record = createBotMemoryRecord(fs)
    const context = createBotTurnContext(fs, undefined, undefined, undefined, record)

    const instructions = await botSessionInstructions(
      context,
      [{ ...devBot, id: 'bot-dev', folder: 'dev' }],
      {
        sessionId: 's1',
        provider: 'claude',
        location: { workspaceId: folderWorkspaceKey('work-1') },
        providerHandleChain: [],
        instructionsEachStart: false
      },
      project,
      null,
      fs,
      botsRoot
    )
    expect(instructions).toContain('HOME SOUL')
    expect(instructions).not.toContain('PROJECT SOUL')

    const asked: AgentJournalMessageItem = {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: '[Orca event]' }],
      memorySource: 'Webhook deploys'
    }
    const plan = await context.plan('s1', asked)
    plan?.given(TAKEN)
    expect(plan?.text ?? '').not.toContain('PROJECT SOUL')

    writeFileSync(join(home, 'MEMORY.md'), '- 2026-12-10 deploys at noon\n- 2026-12-01 home fact\n')
    const wrote: AgentJournalItemBody = {
      kind: 'tool-call',
      name: 'Edit',
      input: { file_path: join(home, 'MEMORY.md'), new_string: '- 2026-12-10 deploys at noon' },
      state: 'completed'
    }
    const items = [asked, wrote].map((body, index) => ({
      itemId: `i${index}`,
      revision: 1,
      sequence: index + 1,
      observedAt: 1,
      body
    }))
    context.turnEnded?.('s1', 't1', async () => ({ items, openerIds: new Map() }))
    // Steps for one bot run in order, so this one waits out the turn end's.
    await record.after('bot-dev', async () => undefined)

    expect(readFileSync(join(project, 'SOUL.md'), 'utf8')).toBe('PROJECT SOUL\n')
    expect(readFileSync(join(project, 'MEMORY.md'), 'utf8')).toBe('- project note\n')
    expect(readFileSync(join(home, 'MEMORY.md'), 'utf8')).toBe(
      '- 2026-12-10 deploys at noon · from: Webhook deploys\n- 2026-12-01 home fact\n'
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

// The command and paths are quoted for the machine the test runs on; Windows quotes them differently.
it.skipIf(process.platform === 'win32')(
  "a work folder chat's rules name every bot file in the home and drop the worker hand-off",
  () => {
    const place = { workFolder: '/projects/shop', home: '/homes/dev' }
    const block = botRulesBlock('claude', place)
    expect(botRulesBlock('claude')).toContain(BOT_WORKER_HANDOFF_RULE_PREFIX)
    expect(block).not.toContain(BOT_WORKER_HANDOFF_RULE_PREFIX)
    expect(block).toContain("'/homes/dev/memory'")
    const ours = new Set(botWorkFolderRules(place))
    const orcas = block
      .split('\n')
      .filter((line) => !ours.has(line))
      .join('\n')
    expect(orcas).not.toMatch(/(?<![\w./\\-])(?:(?:memory|skills)\/|(?:MEMORY|SOUL)\.md)/)
    expect(orcas).not.toMatch(/find memory\b/)
    expect(
      botRulesBlock('claude', { workFolder: '/projects/shop', home: '/srv/봇memory/x' })
    ).toContain("find '/srv/봇memory/x/memory' -maxdepth")
  }
)
