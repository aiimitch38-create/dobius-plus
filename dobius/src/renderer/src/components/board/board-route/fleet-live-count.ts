import type { AgentStatusEntry } from '../../../../../shared/agent-status-types'
import type { FleetPulseSnapshot } from '../../../../../shared/fleet-pulse'

export const FLEET_PULSE_FRESH_FOR_MS = 10 * 60 * 1000

export type FleetLiveCountInput = {
  focusedCanvasLiveCount: number
  agentStatusByPaneKey: Readonly<Record<string, AgentStatusEntry>>
  pulse: FleetPulseSnapshot | null
  now: number
  statusStaleAfterMs: number
}

/** Merge local pane state and the periodic fleet snapshot without lowering the existing count. */
export function fleetLiveCount(input: FleetLiveCountInput): number {
  let inAppLive = 0
  for (const entry of Object.values(input.agentStatusByPaneKey)) {
    if (
      input.now - entry.updatedAt <= input.statusStaleAfterMs &&
      (entry.state === 'working' || entry.state === 'waiting' || entry.state === 'blocked')
    ) {
      inAppLive += 1
    }
  }

  let live = Math.max(0, input.focusedCanvasLiveCount, inAppLive)
  if (input.pulse) {
    const generatedAt = Date.parse(input.pulse.generated_at)
    if (
      Number.isFinite(generatedAt) &&
      input.now - generatedAt <= FLEET_PULSE_FRESH_FOR_MS
    ) {
      live = Math.max(live, input.pulse.summary.live_count)
    }
  }
  return live
}
