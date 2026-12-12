import { useAppStore, type AppState } from '@/store'
import { useMemo } from 'react'
import type { BoardState } from '@/store/slices/board'
import { describeLoopWorkspaces } from '../../../../../shared/automation-loop-workspaces'
import {
  loopScopeWorkspaceIds,
  type LoopWorkspace
} from '../../../../../shared/automation-loop-scope'
import type { AutomationLoopScope } from '../../../../../shared/automation-loop-types'

type ScopeState = Pick<
  AppState,
  'boardsByWorktree' | 'repos' | 'projectHostSetups' | 'folderWorkspaces' | 'projectGroups'
>

export function useLoopScopeState(): { state: ScopeState; workspaces: LoopWorkspace[] } {
  // Subscribe only to scope inputs, not streamed output or agent status updates.
  const boardsByWorktree = useAppStore((s) => s.boardsByWorktree)
  const repos = useAppStore((s) => s.repos)
  const projectHostSetups = useAppStore((s) => s.projectHostSetups)
  const folderWorkspaces = useAppStore((s) => s.folderWorkspaces)
  const projectGroups = useAppStore((s) => s.projectGroups)
  return useMemo(() => {
    const state = { boardsByWorktree, repos, projectHostSetups, folderWorkspaces, projectGroups }
    return { state, workspaces: loopScopeCatalog(state) }
  }, [boardsByWorktree, repos, projectHostSetups, folderWorkspaces, projectGroups])
}

export function loopScopeCatalog(state: ScopeState): LoopWorkspace[] {
  return describeLoopWorkspaces(
    state.boardsByWorktree ?? {},
    state.repos ?? [],
    state.projectHostSetups ?? [],
    state.folderWorkspaces ?? [],
    state.projectGroups ?? []
  )
}

export function loopScopeLabel(
  scope: AutomationLoopScope | undefined,
  workspaces: readonly LoopWorkspace[]
): string {
  if (!scope) {
    return 'This board (original scope)'
  }
  if (scope.type === 'all-consoles') {
    return 'All Dobius consoles'
  }
  const label = workspaces.find(
    (w) => w.projectId === scope.projectId && w.hostId === scope.hostId
  )?.label
  return `Selected project: ${label ?? scope.projectId} · ${scope.hostId}`
}

export function boardForLoopScope(
  scope: AutomationLoopScope | undefined,
  worktreeId: string,
  workspaces: readonly LoopWorkspace[],
  boards: Record<string, BoardState>,
  fallback: BoardState
): BoardState {
  if (!scope) {
    return fallback
  }
  const selected = loopScopeWorkspaceIds({ scope, worktreeId }, workspaces).flatMap((id) =>
    boards[id] ? [boards[id]] : []
  )
  return {
    ...fallback,
    cards: selected.flatMap((board) => board.cards),
    groups: selected.flatMap((board) => board.groups)
  }
}

export function projectScopeKey(projectId: string, hostId: string): string {
  return JSON.stringify([projectId, hostId])
}
