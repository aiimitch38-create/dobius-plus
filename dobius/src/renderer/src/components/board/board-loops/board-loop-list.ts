import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Automation } from '../../../../../shared/automations-types'

export const AUTOMATIONS_CHANGED_EVENT = 'dobius:automations-changed'
const REFRESH_MS = 5_000
const EMPTY_LOOPS: Automation[] = []

export function isBoardLoopFor(automation: Automation, worktreeId: string): boolean {
  return !automation.loop?.scope && automation.loop?.worktreeId === worktreeId
}

// Why: main mutates loop state (last fire, cursor, retirement) on its own tick,
// so the list re-reads on a short interval as well as on change events.
export function useBoardLoops(
  worktreeId: string | null,
  includeAll = false
): {
  loops: Automation[]
  loading: boolean
  error: string | null
  refresh: () => void
} {
  const lifetime = useMemo(
    () => ({ worktreeId, includeAll, active: false, epoch: 0, acceptedRequest: 0 }),
    [worktreeId, includeAll]
  )
  const latestRequest = useRef(0)
  const [snapshot, setSnapshot] = useState({
    lifetime,
    loops: EMPTY_LOOPS,
    loading: true,
    error: null as string | null
  })
  const refresh = useCallback(() => {
    if (!worktreeId || !lifetime.active) {
      return
    }
    const request = ++latestRequest.current
    const epoch = lifetime.epoch
    window.api.automations
      .list()
      .then((all) => {
        // Why: polling/change reads can finish out of order, even after A → B → A.
        if (lifetime.active && epoch === lifetime.epoch && request > lifetime.acceptedRequest) {
          // Why: slow reads must still make progress while a newer poll is pending.
          lifetime.acceptedRequest = request
          setSnapshot({
            lifetime,
            loops: all.filter((a) =>
              includeAll ? Boolean(a.loop) : isBoardLoopFor(a, worktreeId)
            ),
            loading: false,
            error: null
          })
        }
      })
      .catch((error: unknown) => {
        if (lifetime.active && epoch === lifetime.epoch && request === latestRequest.current) {
          console.error('[board-loops] list failed', error)
          setSnapshot((current) => ({
            lifetime,
            loops: current.lifetime === lifetime ? current.loops : EMPTY_LOOPS,
            loading: false,
            error: 'Could not load loops.'
          }))
        }
      })
  }, [worktreeId, lifetime, includeAll])
  useEffect(() => {
    lifetime.active = true
    refresh()
    // Why: a hidden window has nobody reading loop state; change events still refresh at once.
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        refresh()
      }
    }, REFRESH_MS)
    window.addEventListener(AUTOMATIONS_CHANGED_EVENT, refresh)
    return () => {
      lifetime.active = false
      lifetime.epoch += 1
      latestRequest.current += 1
      window.clearInterval(timer)
      window.removeEventListener(AUTOMATIONS_CHANGED_EVENT, refresh)
    }
  }, [refresh, lifetime])
  // Why: don't render the previous workspace's rows before the new read settles.
  return {
    loops: snapshot.lifetime === lifetime ? snapshot.loops : EMPTY_LOOPS,
    loading: snapshot.lifetime !== lifetime || snapshot.loading,
    error: snapshot.lifetime === lifetime ? snapshot.error : null,
    refresh
  }
}

export function notifyAutomationsChanged(): void {
  window.dispatchEvent(new Event(AUTOMATIONS_CHANGED_EVENT))
}
