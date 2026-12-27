import { useEffect, useState } from 'react'
import type { AgentStatusEntry } from '../../../../../shared/agent-status-types'
import type { FleetPulseSnapshot } from '../../../../../shared/fleet-pulse'
import { fleetLiveCount } from './fleet-live-count'

export function useFleetLiveCount(
  focusedCanvasLiveCount: number,
  agentStatusByPaneKey: Readonly<Record<string, AgentStatusEntry>>,
  statusStaleAfterMs: number
): { live: number; pulse: FleetPulseSnapshot | null } {
  const [pulse, setPulse] = useState<FleetPulseSnapshot | null>(null)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let mounted = true
    let unsubscribe = (): void => undefined
    const accept = (snapshot: FleetPulseSnapshot | null): void => {
      if (mounted) {
        setPulse(snapshot)
      }
    }
    const fleetPulseApi = window.api?.fleetPulse
    if (fleetPulseApi) {
      try {
        void fleetPulseApi.get().then(accept, () => accept(null))
        unsubscribe = fleetPulseApi.onUpdated(accept)
      } catch {
        accept(null)
      }
    }
    const clock = setInterval(() => setNow(Date.now()), 60_000)
    return () => {
      mounted = false
      clearInterval(clock)
      unsubscribe()
    }
  }, [])

  return {
    live: fleetLiveCount({
      focusedCanvasLiveCount,
      agentStatusByPaneKey,
      pulse,
      now,
      statusStaleAfterMs
    }),
    pulse
  }
}
