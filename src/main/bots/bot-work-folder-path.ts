import type * as path from 'node:path'
import { normalizeRuntimePathForLocalPlatform } from '../../shared/file-access/cross-platform-path'

export type BotWorkFolderPathApi = Pick<typeof path, 'isAbsolute' | 'resolve' | 'relative' | 'sep'>

/** A folder a bot may work in: absolute, and never the bots root or anything under it. */
export function checkBotWorkFolderPath(input: {
  folderPath: string
  botsRoot: string
  pathApi: BotWorkFolderPathApi
  platform: NodeJS.Platform
}): { ok: true; folderPath: string } | { ok: false; reason: 'not-absolute' | 'inside-bots-root' } {
  const { folderPath, botsRoot, pathApi, platform } = input
  if (!pathApi.isAbsolute(folderPath)) {
    return { ok: false, reason: 'not-absolute' }
  }
  // Comparison keys only: the macOS picker's NFD and an agent's NFC name the same folder.
  const key = (value: string) =>
    normalizeRuntimePathForLocalPlatform(pathApi.resolve(value), platform)
  const fromRoot = pathApi.relative(key(botsRoot), key(folderPath))
  // A segment, not a prefix: `..notes` under the root is still inside it.
  const outside =
    fromRoot === '..' || fromRoot.startsWith(`..${pathApi.sep}`) || pathApi.isAbsolute(fromRoot)
  return outside ? { ok: true, folderPath } : { ok: false, reason: 'inside-bots-root' }
}
