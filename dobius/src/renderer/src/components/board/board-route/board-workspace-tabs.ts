import type { BoardWorkspaceTab } from '../board-chrome/BoardTopBar'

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
