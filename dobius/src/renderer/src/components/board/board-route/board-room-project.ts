import type { AppState } from '@/store'
import { parseWorkspaceKey } from '../../../../../shared/workspace-scope'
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
