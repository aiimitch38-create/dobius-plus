import type { ExecutionAdmission } from '../agents/execution-gate'
import type { VertexTask, VertexTaskPatch } from '../../shared/vertex-task-types'

export type BugAutoFixRepo = { id: string; name: string; path: string }

export type BugAutoFixWorktree = {
  worktreeId: string
  worktreePath?: string
  branch?: string
  warning?: string
}

export type BugAutoFixDeps = {
  listTasks: () => VertexTask[]
  updateTask: (taskId: string, patch: VertexTaskPatch) => VertexTask | null
  isEnabled: () => boolean
  admission: () => ExecutionAdmission
  /** Registered repos whose Kanban project id equals `projectId`. */
  findRepos: (projectId: string) => BugAutoFixRepo[]
  createWorktree: (req: {
    repoId: string
    name: string
    prompt: string
    comment: string
    /** The card's screenshot files, copied into the new workspace before the
     *  agent starts (the prompt names them by their copied path). */
    screenshots: string[]
    baseRevision?: string
  }) => Promise<BugAutoFixWorktree>
  /** Does this workspace have a terminal with a running agent? Throwing means unknown. */
  isWorktreeLive: (worktreeId: string) => Promise<boolean>
  /** The workspace an interrupted start created: null only when the lookup is
   *  authoritative that it does not exist; 'unknown' when it could not tell. */
  findWorktree: (repoId: string, name: string) => Promise<BugAutoFixWorktree | null | 'unknown'>
  /** A reason auto-fix cannot run on this machine at all (e.g. Windows), or null. */
  unsupportedReason?: () => string | null
  /** The TUI agent createWorktree launches, for the card. */
  agentName: () => string
  graceMs?: number
  now?: () => number
  log?: (message: string, error?: unknown) => void
}
