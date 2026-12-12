import type { FolderWorkspace, ProjectGroup, ProjectHostSetup, Repo } from './types'
import {
  getRepoExecutionHostId,
  normalizeExecutionHostId,
  toSshExecutionHostId
} from './execution-host'
import { getProjectHostSetupForRepo } from './project-host-setup-projection'
import { getRepoIdFromWorktreeId } from './worktree-id'
import { parseWorkspaceKey } from './workspace-scope'
import { areRuntimePathsEqual } from './worktree-ownership'
import type { LoopWorkspace } from './automation-loop-scope'

/** The renderer and runner use the same identities; path text never crosses hosts. */
export function describeLoopWorkspaces(
  boards: unknown,
  repos: readonly Repo[],
  setups: readonly ProjectHostSetup[] = [],
  rooms: readonly FolderWorkspace[] = [],
  groups: readonly ProjectGroup[] = []
): LoopWorkspace[] {
  if (!boards || typeof boards !== 'object' || Array.isArray(boards)) {
    return []
  }
  return Object.keys(boards).flatMap<LoopWorkspace>((worktreeId) => {
    const parsed = parseWorkspaceKey(worktreeId)
    const room =
      parsed?.type === 'folder'
        ? rooms.find((entry) => entry.id === parsed.folderWorkspaceId && !entry.isArchived)
        : undefined
    const group = room ? groups.find((entry) => entry.id === room.projectGroupId) : undefined
    const connectionId = room?.connectionId ?? group?.connectionId
    const groupHost = normalizeExecutionHostId(group?.executionHostId)
    const roomHost = groupHost?.startsWith('runtime:')
      ? groupHost
      : connectionId
        ? toSshExecutionHostId(connectionId)
        : (groupHost ?? 'local')
    const matches =
      parsed?.type === 'folder'
        ? room
          ? repos.filter(
              (repo) =>
                getRepoExecutionHostId(repo) === roomHost &&
                areRuntimePathsEqual(repo.path, room.folderPath)
            )
          : []
        : repos.filter(
            (repo) =>
              repo.id ===
              getRepoIdFromWorktreeId(parsed?.type === 'worktree' ? parsed.worktreeId : worktreeId)
          )
    const repo = matches.length === 1 ? matches[0] : undefined
    if (!repo) {
      return room ? [{ worktreeId, projectId: null, hostId: roomHost, label: room.name }] : []
    }
    const setup = getProjectHostSetupForRepo(setups, repo)
    if (setup.hostId !== getRepoExecutionHostId(repo)) {
      return []
    }
    return [
      { worktreeId, projectId: setup.projectId, hostId: setup.hostId, label: repo.displayName }
    ]
  })
}
