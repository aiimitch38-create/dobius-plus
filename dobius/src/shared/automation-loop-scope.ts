import type { AutomationLoop, AutomationLoopScope } from './automation-loop-types'
import { normalizeExecutionHostId } from './execution-host'

export type LoopWorkspace = {
  worktreeId: string
  projectId: string | null
  hostId: string
  label?: string
}

export function normalizeLoopScope(raw: unknown): AutomationLoopScope | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const scope = raw as Record<string, unknown>
  if (scope.type === 'all-consoles') {
    return { type: 'all-consoles' }
  }
  if (scope.type === 'project' && typeof scope.projectId === 'string' && scope.projectId.trim()) {
    const hostId = typeof scope.hostId === 'string' ? normalizeExecutionHostId(scope.hostId) : null
    return hostId ? { type: 'project', projectId: scope.projectId, hostId } : null
  }
  return null
}

export function loopScopeWorkspaceIds(
  loop: Pick<AutomationLoop, 'scope' | 'worktreeId'>,
  workspaces: readonly LoopWorkspace[]
): string[] {
  if (!loop.scope) {
    return [loop.worktreeId]
  }
  const scope = normalizeLoopScope(loop.scope)
  if (!scope) {
    return []
  }
  return workspaces
    .filter(
      (workspace) =>
        // Runtime-environment boards belong to another runtime's terminal registry.
        !workspace.hostId.startsWith('runtime:') &&
        (scope.type === 'all-consoles' ||
          (workspace.projectId === scope.projectId && workspace.hostId === scope.hostId))
    )
    .map((workspace) => workspace.worktreeId)
}

export function loopContextWorkspace(loop: AutomationLoop): string | null {
  return loop.scope ? loop.contextWorktreeId || null : loop.worktreeId
}

export function loopContextAllowed(
  loop: AutomationLoop,
  workspaces: readonly LoopWorkspace[]
): boolean {
  const context = loopContextWorkspace(loop)
  return !loop.scope || !context || loopScopeWorkspaceIds(loop, workspaces).includes(context)
}
