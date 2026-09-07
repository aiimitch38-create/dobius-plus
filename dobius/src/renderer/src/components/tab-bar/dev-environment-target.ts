import { browserUrlForPort } from '@/lib/workspace-port-urls'
import type { WorkspacePort, WorkspacePortScanResult } from '../../../../shared/workspace-ports'

type OwnedPort = Extract<WorkspacePort, { kind: 'workspace' }>

export type DevEnvironmentTarget = {
  url: string
  port: number
}

/** Pick the dev server to open as a Dev Environment tab for a worktree.
 *
 *  ponytail: heuristic, not configuration. The port scanner already attributes
 *  listeners to a worktree, and a listener that advertised its own URL in
 *  terminal output (Vite/Next print one on boot) is almost always the dev
 *  server, so those win. Ties break on the lowest port so the choice is stable
 *  across scans. If this ever picks the wrong server, the upgrade is an
 *  explicit per-worktree setting, not a cleverer guess. */
export function resolveDevEnvironmentTarget(
  scan: WorkspacePortScanResult | null | undefined,
  worktreeId: string | null | undefined
): DevEnvironmentTarget | null {
  if (!scan || !worktreeId) {
    return null
  }
  const owned = scan.ports.filter(
    (candidate): candidate is OwnedPort =>
      candidate.kind === 'workspace' &&
      candidate.owner.worktreeId === worktreeId &&
      candidate.protocol !== 'unknown'
  )
  if (owned.length === 0) {
    return null
  }
  const best = owned.reduce((left, right) => {
    const leftAdvertised = Boolean(left.advertisedUrl)
    const rightAdvertised = Boolean(right.advertisedUrl)
    if (leftAdvertised !== rightAdvertised) {
      return leftAdvertised ? left : right
    }
    return left.port <= right.port ? left : right
  })
  return { url: browserUrlForPort(best), port: best.port }
}
