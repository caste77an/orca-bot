// Any folder on disk: only the owner's own window or phone may name one, never a teammate or an agent's CLI.
import { describe, expect, it } from 'vitest'
import { CLI_AGENT_CALLER_CLIENT_CAPABILITY } from '../../../../shared/remote-runtime/cli-agent-caller-capability'
import { makeTestBot } from '../../../bots/bot.test-fixture'
import {
  DESKTOP_RPC_CALLER,
  LOCAL_CLI_RPC_CALLER,
  resolveRpcCallerIdentity
} from '../callers/rpc-caller-identity'
import type { RpcContext } from '../core'
import { botShareCallerScopeOf } from '../server/pairing/device-principal'
import { startBotFolderSession } from './bots-session-folder'

const RUNTIME_REACHED = 'runtime reached'

/** The error a start in a folder ends with, and how often it read the runtime, which throws when read. */
async function startAs(identity: Pick<RpcContext, 'caller' | 'callerScope'>) {
  let runtimeReads = 0
  const context = {
    ...identity,
    get runtime(): never {
      runtimeReads += 1
      throw new Error(RUNTIME_REACHED)
    }
  }
  const error = await startBotFolderSession(context, makeTestBot(), '/Users/kim/shop', undefined)
    .then(() => 'started')
    .catch((thrown: unknown) => (thrown instanceof Error ? thrown.message : String(thrown)))
  return { error, runtimeReads }
}

describe('startBotFolderSession', () => {
  it('lets only the owner’s own window or phone reach the folder', async () => {
    const teammateDevice = {
      botId: 'bot-1',
      accountId: 'mate',
      deviceId: 'mate-desktop',
      scope: 'runtime' as const,
      devicePublicKeyB64: 'key',
      pairedAt: 1
    }
    const callers = {
      // A share device's call is stamped as its socket's: a paired device, with the teammate's scope.
      teammate: {
        caller: resolveRpcCallerIdentity({ pairedDeviceId: teammateDevice.deviceId }),
        callerScope: botShareCallerScopeOf(teammateDevice, undefined)
      },
      localCli: { caller: LOCAL_CLI_RPC_CALLER },
      pairedAgentCli: {
        caller: resolveRpcCallerIdentity({
          pairedDeviceId: 'laptop',
          clientCapabilities: [CLI_AGENT_CALLER_CLIENT_CAPABILITY]
        })
      },
      noIdentity: { caller: resolveRpcCallerIdentity({ clientKind: 'runtime' }) },
      desktopWindow: { caller: DESKTOP_RPC_CALLER },
      pairedPhone: {
        caller: resolveRpcCallerIdentity({ pairedDeviceId: 'phone', clientKind: 'mobile' })
      }
    }
    const outcomes = Object.fromEntries(
      await Promise.all(
        Object.entries(callers).map(async ([name, identity]) => [name, await startAs(identity)])
      )
    )
    const refused = { error: 'folder_not_offered', runtimeReads: 0 }
    const reached = { error: RUNTIME_REACHED, runtimeReads: 1 }
    expect(outcomes).toEqual({
      teammate: refused,
      localCli: refused,
      pairedAgentCli: refused,
      noIdentity: refused,
      desktopWindow: reached,
      pairedPhone: reached
    })
  })
})
