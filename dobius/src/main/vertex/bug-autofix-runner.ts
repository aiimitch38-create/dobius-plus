/* Bug auto-fix: a bug reported on the Kanban starts ONE fixing agent.
 *
 * Trigger is narrow on purpose (a fix agent edits code without a click):
 * only bug cards main itself stamped as operator-filed (`provenance`, set by
 * the vertexTasks:create IPC for the top frame of a first-party window), with
 * a project, in To Do, not assigned to a Dobius custom agent (the board's own
 * auto-dispatch owns those) and not made by an agent. Agent- and CLI-created
 * cards never trigger it, so a fix agent filing a bug cannot spawn another.
 *
 * Every decision is written to the card (`task.autoFix`) before anything
 * starts, including the worktree name it is about to create, so a restart, a
 * re-render or a second event never starts a second agent for the same card,
 * and a restart can find the workspace an interrupted start left behind.
 *
 * Slots (at most 2) count live work, not card columns: starts in flight, plus
 * dispatched fixes whose workspace still has a running agent (or that started
 * less than `graceMs` ago, while the agent boots). Fixes started this session
 * keep counting even if their card is deleted.
 *
 * Paused crew: cards stay 'queued' and start after Resume (the pump re-checks
 * every PUMP_MS). Setting off: nothing new is queued and nothing queued starts.
 *
 * Spend: a terminal agent in a managed workspace has no per-run dollar cap
 * (maxBudgetUsd only exists for SDK runs through startAgentRun). The limits
 * here are the 2-slot cap and one agent per card. */

import { BUG_FIX_WORKTREE_PREFIX } from '../../shared/bug-fix-agent-profile'
import { buildBugFixPrompt } from './bug-fix-prompt'
import type { BugAutoFixDeps } from './bug-autofix-contract'
import type { VertexTask, VertexTaskAutoFix, VertexTaskPatch } from '../../shared/vertex-task-types'

export const BUG_AUTOFIX_MAX_RUNNING = 2
/** Why a delay: the report dialog adds screenshot paths in a second write. */
export const BUG_AUTOFIX_SETTLE_MS = 5_000
export const BUG_AUTOFIX_PUMP_MS = 30_000
/** A fresh agent (or one reattaching after a restart) may not report yet. */
export const BUG_AUTOFIX_GRACE_MS = 2 * 60_000

export type { BugAutoFixRepo, BugAutoFixWorktree, BugAutoFixDeps } from './bug-autofix-contract'

export function isBugAutoFixCandidate(task: VertexTask): boolean {
  return (
    task.type === 'bug' &&
    !task.autoFix &&
    (task.provenance?.channel === 'operator-ui' || task.provenance?.channel === 'process-crash') &&
    task.status === 'todo' &&
    Boolean(task.projectId) &&
    task.assignee?.kind !== 'agent' &&
    task.origin?.kind !== 'agent'
  )
}

/** Unique per card, so two bugs with the same title never race for one name. */
export function bugFixWorktreeName(task: Pick<VertexTask, 'id' | 'title'>): string {
  const slug = task.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/g, '')
  const id =
    task.id
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 8) || 'card'
  return `${BUG_FIX_WORKTREE_PREFIX}${slug || 'bug'}-${id}`
}

export { buildBugFixPrompt } from './bug-fix-prompt'

/** Starts awaiting their workspace, by card id. Module-wide so an instance
 *  swapped in by configureBugAutoFix never mistakes a sibling's start for an
 *  interrupted one. */
const pending = new Set<string>()

/** Test seam. */
export function resetBugAutoFixPendingForTest(): void {
  pending.clear()
}

export function createBugAutoFix(deps: BugAutoFixDeps) {
  const now = deps.now ?? Date.now
  const graceMs = deps.graceMs ?? BUG_AUTOFIX_GRACE_MS
  const log = deps.log ?? ((message: string, error?: unknown) => console.warn(message, error ?? ''))
  const bootAt = now()
  let pumping = false
  let disposed = false
  const unsupported = (): string | null => deps.unsupportedReason?.() ?? null
  /** Fixes started this session, so a deleted card still counts its agent. */
  const startedHere = new Map<string, { worktreeId: string; startedAt: number }>()

  const write = (taskId: string, patch: VertexTaskPatch): VertexTask | null => {
    try {
      return deps.updateTask(taskId, patch)
    } catch (error) {
      log(`[bug-autofix] could not update card ${taskId}`, error)
      return null
    }
  }

  const mark = (
    task: VertexTask,
    record: Omit<VertexTaskAutoFix, 'queuedAt' | 'updatedAt'>,
    extra: VertexTaskPatch = {}
  ): VertexTask | null =>
    write(task.id, {
      ...extra,
      autoFix: { queuedAt: task.autoFix?.queuedAt ?? now(), ...record, updatedAt: now() }
    })

  const listTasks = (): VertexTask[] | null => {
    try {
      return deps.listTasks()
    } catch (error) {
      log('[bug-autofix] could not read the Kanban', error)
      return null
    }
  }

  /** Unknown counts as live: a wrong "free" would start a third agent. */
  const isLive = async (worktreeId: string): Promise<boolean> => {
    try {
      return await deps.isWorktreeLive(worktreeId)
    } catch (error) {
      log(`[bug-autofix] could not check ${worktreeId}`, error)
      return true
    }
  }

  /** Counts live slots; ends dispatched fixes whose agent is definitely gone. */
  const countRunning = async (tasks: VertexTask[]): Promise<number> => {
    const busy = new Set<string>(pending)
    const dispatched = new Map(startedHere)
    for (const task of tasks) {
      const fix = task.autoFix
      if (fix?.status === 'starting') {
        busy.add(task.id)
      } else if (fix?.status === 'dispatched' && fix.worktreeId) {
        dispatched.set(task.id, {
          worktreeId: fix.worktreeId,
          startedAt: fix.startedAt ?? fix.updatedAt
        })
      } else {
        dispatched.delete(task.id)
      }
    }
    const byId = new Map(tasks.map((task) => [task.id, task]))
    for (const [taskId, run] of dispatched) {
      if (busy.has(taskId)) {
        continue
      }
      const young = now() - run.startedAt < graceMs || now() - bootAt < graceMs
      if (young || (await isLive(run.worktreeId))) {
        busy.add(taskId)
        continue
      }
      startedHere.delete(taskId)
      const task = byId.get(taskId)
      if (task?.autoFix?.status === 'dispatched') {
        mark(task, { ...task.autoFix, status: 'ended' })
      }
    }
    return busy.size
  }

  /** Called once per created card. Returns true when the card was queued. */
  const queue = (task: VertexTask): boolean => {
    if (disposed || !deps.isEnabled() || !isBugAutoFixCandidate(task)) {
      return false
    }
    const reason = unsupported()
    if (reason) {
      mark(task, { status: 'skipped', reason })
      return false
    }
    return mark(task, { status: 'queued' }) !== null
  }

  const start = async (task: VertexTask, repo: BugAutoFixRepo): Promise<void> => {
    const worktreeName = bugFixWorktreeName(task)
    // Why claim first: In Progress keeps the project lead from also claiming
    // the card, and 'starting' (with the name about to be created) on disk
    // means a crash can never start it twice and a restart can find it.
    const claimed = mark(
      task,
      { status: 'starting', agent: deps.agentName(), repoId: repo.id, worktreeName },
      { status: 'in-progress' }
    )
    if (!claimed) {
      return
    }
    pending.add(task.id)
    try {
      const created = await deps.createWorktree({
        repoId: repo.id,
        name: worktreeName,
        prompt: buildBugFixPrompt(claimed, repo),
        comment: `Auto-fix for Kanban bug: ${task.title}`.slice(0, 200),
        screenshots: (claimed.attachments ?? []).map((a) => a.path),
        ...(claimed.provenance?.channel === 'process-crash'
          ? { baseRevision: claimed.provenance.sourceRevision }
          : {})
      })
      const startedAt = now()
      startedHere.set(task.id, { worktreeId: created.worktreeId, startedAt })
      mark(claimed, {
        ...claimed.autoFix,
        status: 'dispatched',
        worktreeId: created.worktreeId,
        worktreePath: created.worktreePath,
        branch: created.branch,
        startedAt,
        reason: created.warning
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log(`[bug-autofix] could not start a fix agent for card ${task.id}`, error)
      // Back to To Do: the card is not lost, but it is never auto-started again.
      mark(
        claimed,
        { ...claimed.autoFix, status: 'failed', reason: message.slice(0, 300) },
        { status: 'todo' }
      )
    } finally {
      pending.delete(task.id)
    }
  }

  const pump = async (): Promise<void> => {
    if (disposed || pumping) {
      return
    }
    pumping = true
    const started: Promise<void>[] = []
    try {
      await reconcileInterrupted()
      if (disposed || !deps.isEnabled() || !deps.admission().allowed) {
        return
      }
      const tasks = listTasks()
      if (!tasks) {
        return
      }
      const reason = unsupported()
      if (reason) {
        for (const task of tasks) {
          if (task.autoFix?.status === 'queued') {
            mark(task, { status: 'skipped', reason })
          }
        }
        return
      }
      const queued = tasks
        .filter((task) => task.autoFix?.status === 'queued')
        .sort((a, b) => (a.autoFix?.queuedAt ?? 0) - (b.autoFix?.queuedAt ?? 0))
      if (!queued.length) {
        return
      }
      let running = await countRunning(tasks)
      // Why again: the liveness checks awaited; a pause or quit meanwhile wins.
      if (disposed || !deps.isEnabled() || !deps.admission().allowed) {
        return
      }
      for (const task of queued) {
        if (running >= BUG_AUTOFIX_MAX_RUNNING) {
          break
        }
        // Why: while it waited, Carson or a lead may have taken the card.
        if (
          task.status !== 'todo' ||
          task.lease ||
          task.assignee?.kind === 'agent' ||
          (task.provenance?.channel === 'process-crash' &&
            (task.projectId !== task.provenance.projectId ||
              typeof task.provenance.sourceRevision !== 'string' ||
              !/^[a-f0-9]{7,40}$/.test(task.provenance.sourceRevision)))
        ) {
          mark(task, {
            status: 'skipped',
            reason: 'The card was moved or picked up before a slot was free.'
          })
          continue
        }
        const repos = deps.findRepos(task.projectId ?? '')
        if (repos.length !== 1) {
          mark(task, {
            status: 'failed',
            reason:
              repos.length === 0
                ? `No repo in Dobius+ belongs to project "${task.projectId}".`
                : `More than one repo belongs to project "${task.projectId}": ${repos.map((r) => r.path).join(', ')}.`
          })
          continue
        }
        running += 1
        started.push(start(task, repos[0]))
      }
    } finally {
      pumping = false
    }
    await Promise.all(started)
  }

  /** A 'starting' with no live start behind it (the last session died
   *  mid-start) is settled from the workspace list: found becomes 'dispatched'
   *  (liveness decides its slot), authoritatively absent becomes 'failed', and
   *  an unavailable lookup leaves it 'starting' (holding its slot) for the
   *  next pump. Never restarted. Runs at the start of every pump. */
  const reconcileInterrupted = async (): Promise<void> => {
    const tasks = listTasks() ?? []
    for (const task of tasks) {
      const fix = task.autoFix
      if (fix?.status !== 'starting' || pending.has(task.id)) {
        continue
      }
      let found: BugAutoFixWorktree | null | 'unknown' = null
      try {
        found =
          fix.repoId && fix.worktreeName
            ? await deps.findWorktree(fix.repoId, fix.worktreeName)
            : null
      } catch (error) {
        log(`[bug-autofix] could not look for ${fix.worktreeName}`, error)
        found = 'unknown'
      }
      // Why re-check: a start in this session may have begun during the await.
      if (found === 'unknown' || pending.has(task.id)) {
        continue
      }
      if (found) {
        mark(task, {
          ...fix,
          status: 'dispatched',
          worktreeId: found.worktreeId,
          worktreePath: found.worktreePath,
          branch: found.branch,
          startedAt: fix.updatedAt,
          reason: 'Dobius+ restarted while this fix was starting; its workspace was found.'
        })
      } else {
        mark(task, {
          ...fix,
          status: 'failed',
          reason: 'Dobius+ closed before this fix agent started. No workspace was created.'
        })
      }
    }
  }

  const dispose = (): void => {
    disposed = true
  }

  return { queue, pump, reconcileInterrupted, dispose }
}

export type BugAutoFix = ReturnType<typeof createBugAutoFix>
