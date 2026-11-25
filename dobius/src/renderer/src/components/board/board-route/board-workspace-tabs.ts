import type { BoardWorkspaceTab } from '../board-chrome/BoardTopBar'
import type { FolderWorkspace } from '../../../../../shared/types'
import { folderWorkspaceKey } from '../../../../../shared/workspace-scope'
import { areRuntimePathsEqual } from '../../../../../shared/worktree-ownership'

export type BoardWorkspaceSource = {
  id: string
  displayName: string
  branch: string
  isArchived: boolean
  sortOrder: number
  purpose?: string
  dobiusCreationSource?: 'desktop' | 'runtime' | 'cli' | 'ssh'
}

function branchLabel(branch: string): string {
  return branch.replace(/^refs\/heads\//, '')
}

/** True for a git worktree an agent or the CLI made (lead, worker, bug auto-fix). */
export function isAgentWorktree(w: Pick<BoardWorkspaceSource, 'dobiusCreationSource'>): boolean {
  return w.dobiusCreationSource === 'runtime' || w.dobiusCreationSource === 'cli'
}

/**
 * Active-repo workspaces as Board tabs; count = console cards on that worktree's board.
 * Why agent worktrees are skipped (Carson, 2026-11-25): the top tabs are workspaces;
 * git worktrees live in Source Control. The open one still shows so it can be left.
 */
export function boardWorkspaceTabs(
  worktrees: readonly BoardWorkspaceSource[],
  consoleCountByWorktree: Readonly<Record<string, number>>,
  openWorktreeId?: string | null
): BoardWorkspaceTab[] {
  return worktrees
    .filter((w) => !w.isArchived && (!isAgentWorktree(w) || w.id === openWorktreeId))
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((w) => ({
      id: w.id,
      name: w.displayName.trim() || branchLabel(w.branch) || w.id,
      count: consoleCountByWorktree[w.id] ?? 0,
      ...(w.purpose ? { purpose: w.purpose } : {})
    }))
}

export type BoardRoomSource = Pick<
  FolderWorkspace,
  | 'id'
  | 'name'
  | 'folderPath'
  | 'comment'
  | 'isArchived'
  | 'createdAt'
  | 'purpose'
  | 'connectionId'
  | 'projectGroupId'
>

/** Rooms are local-only: drop any folder workspace that runs on SSH, itself or via its group. */
export function localRooms<R extends BoardRoomSource>(
  rooms: readonly R[],
  groups: readonly { id: string; connectionId?: string | null }[]
): R[] {
  const remoteGroups = new Set(groups.filter((g) => g.connectionId).map((g) => g.id))
  return rooms.filter((r) => !r.connectionId && !remoteGroups.has(r.projectGroupId))
}

/** The project whose folder a room sits on, so the Board keeps its tabs while a room is open. */
export function repoIdForRoom<R extends { id: string; path: string; connectionId?: string | null }>(
  room: Pick<FolderWorkspace, 'folderPath'> | undefined,
  repos: readonly R[]
): string | null {
  // Why local only: rooms are local-only today, and an SSH repo can share the same path text.
  const match = room
    ? repos.find((r) => !r.connectionId && areRuntimePathsEqual(r.path, room.folderPath))
    : undefined
  return match?.id ?? null
}

/**
 * Rooms (folder workspaces on the project's own folder) as top tabs, after the worktree tabs.
 * Why matched by folder path, not repo id (Carson, 2026-11-25): removing and re-adding a project
 * gives it a new id, and the rooms must survive that.
 */
export function boardRoomTabs(
  rooms: readonly BoardRoomSource[],
  repoPath: string | null | undefined,
  consoleCountByWorktree: Readonly<Record<string, number>>
): BoardWorkspaceTab[] {
  if (!repoPath) {
    return []
  }
  return rooms
    .filter((r) => !r.isArchived && areRuntimePathsEqual(r.folderPath, repoPath))
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((r) => {
      const id = folderWorkspaceKey(r.id)
      return {
        id,
        name: r.name.trim() || id,
        count: consoleCountByWorktree[id] ?? 0,
        ...(r.purpose ? { purpose: r.purpose } : {}),
        ...(r.comment.trim() ? { description: r.comment.trim() } : {})
      }
    })
}
