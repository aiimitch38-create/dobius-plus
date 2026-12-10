import {
  createBugAutoFix,
  BUG_AUTOFIX_SETTLE_MS,
  BUG_AUTOFIX_PUMP_MS,
  type BugAutoFix
} from './bug-autofix-runner'
import type { BugAutoFixDeps } from './bug-autofix-contract'
import type { VertexTask } from '../../shared/vertex-task-types'

export * from './bug-autofix-runner'

let active: BugAutoFix | null = null
let timer: ReturnType<typeof setInterval> | null = null
const timeouts = new Set<ReturnType<typeof setTimeout>>()

function later(fn: () => void | Promise<void>): void {
  const handle = setTimeout(() => {
    timeouts.delete(handle)
    void fn()
  }, BUG_AUTOFIX_SETTLE_MS)
  handle.unref?.()
  timeouts.add(handle)
}

/** Installs the app-wide instance and starts its pump; later calls only swap deps. */
export function configureBugAutoFix(deps: BugAutoFixDeps): void {
  active?.dispose()
  active = createBugAutoFix(deps)
  if (!timer) {
    timer = setInterval(() => void active?.pump(), BUG_AUTOFIX_PUMP_MS)
    timer.unref?.()
    // Why on boot: settle the last session's interrupted starts and start
    // what it left 'queued' without waiting a full PUMP_MS.
    later(() => active?.pump())
  }
}

/** App quit: no new pump, no new start. Starts already awaiting their
 *  workspace are refused at the spawn by the gate (see blockExecutionOrigin). */
export function disposeBugAutoFix(): void {
  active?.dispose()
  active = null
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  for (const handle of timeouts) {
    clearTimeout(handle)
  }
  timeouts.clear()
}

/** Hook for the operator create path; a no-op until configureBugAutoFix ran. */
export function onVertexTaskCreated(task: VertexTask): boolean {
  const queued = active?.queue(task) ?? false
  if (queued) {
    later(() => active?.pump())
  }
  return queued
}
