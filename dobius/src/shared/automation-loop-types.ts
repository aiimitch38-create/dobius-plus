// Board loop types: an automation whose run is triggered by board events.
// Re-exported from automations-types so existing imports keep working.
export type AutomationLoopTriggerKind = 'on-idle' | 'on-output-match' | 'goal' | 'schedule'

/** Absent scope retains the original single-board behavior. Project scope is
 * host-specific; only an explicit all-consoles choice crosses hosts. */
export type AutomationLoopScope =
  | { type: 'all-consoles' }
  | { type: 'project'; projectId: string; hostId: string }

/** Board loop target: one console tab, every console in a Board group, or
 *  every console on the board (resolved at fire time, so later consoles count). */
export type AutomationLoopTarget =
  | { type: 'tab'; tabId: string }
  | { type: 'group'; groupId: string }
  | { type: 'board' }
  /** The consoles wired to one orchestrator card, resolved at fire time. */
  | { type: 'orchestrator'; cardId: string }
  /** A hand-picked set of console tabs ("Pick consoles"). */
  | { type: 'tabs'; tabIds: string[] }

export type AutomationLoopTrigger =
  | { kind: 'on-idle'; target: AutomationLoopTarget; debounceMs: number }
  /** Watches every console of `target`; only the console whose output matched is told. */
  | {
      kind: 'on-output-match'
      target: AutomationLoopTarget
      pattern: string
      cooldownMs: number
    }
  | {
      kind: 'goal'
      target: AutomationLoopTarget
      goal: string
      checkEveryMs: number
      maxRuns: number
      /** Who decides the goal is met: 'agent' = a separate read-only judge
       *  session; absent/'self' = the console prints DOBIUS_GOAL itself. */
      judge?: 'agent' | 'self'
    }
  /** Fires every `everyMs`, first one `everyMs` after the loop is created. */
  | { kind: 'schedule'; target: AutomationLoopTarget; everyMs: number }

export type AutomationLoopState = {
  paused: boolean
  runCount: number
  lastFiredAt: number | null
  /** Terminal read cursor (goal, legacy single-tab output-match); output before it was already judged. */
  outputCursor: string | null
  /** Output-match: one read cursor and last fire per watched tab, so consoles never share a cooldown. */
  outputCursors?: Record<string, string>
  firedAtByTab?: Record<string, number>
  retiredAt: number | null
  lastResult: string | null
  /** Goal loops: the agent's latest DOBIUS_GOAL answer since the last run. */
  lastVerdict: 'met' | 'not-met' | null
  /** Command-stop loops: when the last delivered run happened and its check is still owed. */
  stopCheckSince?: number | null
  /** Judged goal loops: when the judge last started; it waits checkEveryMs before the next. */
  judgedAt?: number | null
}

/** Why: a loop is an automation whose run is triggered by board events instead
 *  of its rrule; absent on every pre-loop automation, which stays schedule-driven. */
export type AutomationLoop = {
  worktreeId: string
  scope?: AutomationLoopScope
  /** Explicit workspace for command/goal-card stops on a scoped loop. */
  contextWorktreeId?: string
  trigger: AutomationLoopTrigger
  state: AutomationLoopState
  /** Time-limit stop: the loop retires this long after it was created. */
  stopAfterMs?: number
  /** Run-count stop: the loop retires after this many delivered runs. */
  stopAfterRuns?: number
  /** Command stop: run in the loop's worktree after each run; exit 0 retires the loop. */
  stopCommand?: string
  /** Goal-card stop: the loop retires once every criterion on this Board goal card is checked. */
  stopGoalCardId?: string
  /** Keep firing while the Board is not the visible view. Absent = legacy
   *  behavior (on-idle pauses with the Board, every other kind keeps running). */
  background?: boolean
}
