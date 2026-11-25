import { useAppStore, type AppState } from '@/store'
import { getRepoIdFromWorktreeId } from '../../../../../shared/worktree-id'
import { parseWorkspaceKey } from '../../../../../shared/workspace-scope'
import { areRuntimePathsEqual } from '../../../../../shared/worktree-ownership'
import { localRooms, repoIdForRoom } from './board-workspace-tabs'

/**
 * The real project behind a Board workspace id. A room (`folder:<id>`) has no repo of its own
 * (its stand-in worktree carries a synthetic `folder-workspace:` repo id), so Board panels use
 * the project whose folder the room sits on.
 */
export function boardRepoIdForWorkspace(
  state: Pick<AppState, 'folderWorkspaces' | 'projectGroups' | 'repos' | 'getKnownWorktreeById'>,
  workspaceId: string | null
): string | null {
  if (!workspaceId) {
    return null
  }
  const scope = parseWorkspaceKey(workspaceId)
  if (scope?.type === 'folder') {
    const room = localRooms(
      state.folderWorkspaces.filter((w) => w.id === scope.folderWorkspaceId),
      state.projectGroups
    )[0]
    return repoIdForRoom(room, state.repos)
  }
  return state.getKnownWorktreeById(workspaceId)?.repoId ?? null
}

/**
 * Which worktree id the port scanner credits for this Board. A room's folder is the project's
 * main checkout, so its dev servers are reported under that checkout's id.
 */
export function boardPortOwner(
  state: Pick<
    AppState,
    'folderWorkspaces' | 'projectGroups' | 'repos' | 'getKnownWorktreeById' | 'worktreesByRepo'
  >,
  workspaceId: string
): { repoId: string | undefined; ownerId: string } {
  const repoId = boardRepoIdForWorkspace(state, workspaceId) ?? undefined
  if (parseWorkspaceKey(workspaceId)?.type !== 'folder') {
    return { repoId, ownerId: workspaceId }
  }
  const roomPath = state.getKnownWorktreeById(workspaceId)?.path
  const checkout = (repoId ? (state.worktreesByRepo[repoId] ?? []) : []).find(
    (w) => roomPath !== undefined && areRuntimePathsEqual(w.path, roomPath)
  )
  return { repoId, ownerId: checkout?.id ?? workspaceId }
}

/** Project id for a Board workspace, rooms included; falls back to the id's own repo part. */
export function boardProjectIdOf(workspaceId: string): string {
  return (
    boardRepoIdForWorkspace(useAppStore.getState(), workspaceId) ??
    getRepoIdFromWorktreeId(workspaceId)
  )
}
