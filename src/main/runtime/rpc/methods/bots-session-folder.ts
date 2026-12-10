// `bots.session.start` in a folder the owner picks: the bot's work folder there, made on first use.
import type { Bot } from '../../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../../shared/bots/bot-acts-for'
import type { BotAgent } from '../../../../shared/bots/bot-record-schemas'
import { botOnAgent, startBotSession } from '../../../bots/bot-chat-session'
import { ensureBotWorkFolder, runtimeBotWorkFolders } from '../../../bots/bot-work-folder'
import { botShareScopeOf } from '../../../bots/team-share/bot-share-chats'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import type { RpcContext } from '../core'

export async function startBotFolderSession(
  context: Pick<RpcContext, 'runtime' | 'caller' | 'callerScope'>,
  bot: Bot,
  folderPath: string,
  agent: BotAgent | undefined
): Promise<string> {
  // Any path on disk: a teammate is never offered one, and a bot naming one would leave its sandbox.
  if (botShareScopeOf(context) || !context.caller || isAgentRpcCaller(context.caller)) {
    throw new Error('folder_not_offered')
  }
  const { runtime } = context
  const workFolderWorkspaceId = await ensureBotWorkFolder(
    runtimeBotWorkFolders(runtime),
    botOnAgent(bot, agent),
    folderPath
  )
  // Read again: the work folder was just saved on the bot.
  const saved = runtime.bots.list().find((entry) => entry.id === bot.id)
  if (!saved) {
    throw new Error('bot_not_found')
  }
  return await startBotSession(runtime, botOnAgent(saved, agent), {
    actsFor: { actsFor: [...OWNER_ACTS_FOR] },
    workFolderWorkspaceId
  })
}
