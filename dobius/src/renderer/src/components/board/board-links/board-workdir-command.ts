import { getTuiAgentLaunchCommand, TUI_AGENT_CONFIG } from '../../../../../shared/tui-agent-config'
import type { TuiAgent } from '../../../../../shared/types'

/** POSIX single-quote; safe for spaces and quotes in a folder name. */
function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`
}

/**
 * The launch command for a console whose card sits on one Board (a workspace)
 * while the agent works in another worktree: `cd` there first, then the agent
 * command it would have used (the caller's override, Settings, or the default).
 */
export function workdirLaunchCommand(
  agent: TuiAgent,
  workdirPath: string,
  commandOverride: string | undefined,
  settingsOverride: string | undefined,
  platform: NodeJS.Platform
): string {
  const base =
    commandOverride ||
    settingsOverride ||
    getTuiAgentLaunchCommand(TUI_AGENT_CONFIG[agent], platform)
  return `cd ${shellQuote(workdirPath)} && ${base}`
}
