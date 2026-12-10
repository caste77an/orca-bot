import type * as path from 'node:path'

export type BotWorkFolderPathApi = Pick<typeof path, 'isAbsolute' | 'resolve' | 'relative' | 'sep'>

/** A folder a bot may work in: absolute, and never the bots root or anything under it. */
export function checkBotWorkFolderPath(input: {
  folderPath: string
  botsRoot: string
  pathApi: BotWorkFolderPathApi
}): { ok: true; folderPath: string } | { ok: false; reason: 'not-absolute' | 'inside-bots-root' } {
  const { folderPath, botsRoot, pathApi } = input
  if (!pathApi.isAbsolute(folderPath)) {
    return { ok: false, reason: 'not-absolute' }
  }
  const fromRoot = pathApi.relative(pathApi.resolve(botsRoot), pathApi.resolve(folderPath))
  // A segment, not a prefix: `..notes` under the root is still inside it.
  const outside =
    fromRoot === '..' || fromRoot.startsWith(`..${pathApi.sep}`) || pathApi.isAbsolute(fromRoot)
  return outside ? { ok: true, folderPath } : { ok: false, reason: 'inside-bots-root' }
}
