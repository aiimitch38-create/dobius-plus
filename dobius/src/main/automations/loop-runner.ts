import type { Store } from '../persistence'
import type {
  Automation,
  AutomationLoop,
  AutomationLoopState,
  AutomationRun
} from '../../shared/automations-types'
import { admitLoopFire, normalizeAutomationLoop } from '../../shared/automation-loops'
import { loopTimeUp, scheduleDue } from '../../shared/automation-loop-schedule'
import { stopStateAfterRun } from '../../shared/automation-loop-stop'
import { checkExecutionAdmission } from '../agents/execution-gate'
import { boardGroupTabIdsByName, goalCardComplete } from './board-group-members'
import { resolveLoopTabIds, loopVisibleWorkspaceIds, loopWorkspaces } from './loop-execution-scope'
import { loopContextAllowed, loopContextWorkspace } from '../../shared/automation-loop-scope'
import { setCustomGroupResolver } from '../runtime/orchestration/groups'
import type { LoopDeliveryStatus, LoopTerminals } from './loop-terminals'
import { tickOutputMatch, type OutputMatchHost } from './loop-output-match'
import { HELD_RESULT, LoopHolds, heldFiredAt, notifyLoopHeldByDefault } from './loop-hold'
import {
  LoopStopChecks,
  anyWorking,
  notifyLoopFinishedByDefault,
  type LoopStopChecksOptions,
  type StopCheckStore
} from './loop-stop-check'
import { loopInstruction, loopRunsInBackground } from '../../shared/automation-loop-judge'
import { LoopBoardVisibility } from './loop-board-visibility'
import type { LoopGoalJudge } from './loop-goal-judge'
import { LoopGoalJudging } from './loop-goal-judging'

// Board loops ride the existing automation records: each fire is an
// AutomationRun (trigger = loop kind) so history, last result and deletion
// behave like scheduled automations. Delivery types the loop's instruction
// into the target consoles instead of launching a new agent session.

// Why: output-match and goal loops react to terminal output; a minute is too slow.
const LOOP_TICK_MS = 5 * 1000

const DELIVERY_ERROR: Record<Exclude<LoopDeliveryStatus, 'sent'>, string> = {
  'no-agent': 'Agent not running.',
  'no-terminal': 'Console is not open.',
  permission: 'Agent is waiting for permission.',
  'not-writable': 'Console did not accept input.'
}

type LoopStore = StopCheckStore & Pick<Store, 'createAutomationRun' | 'updateAutomationRun'>

export class LoopRunner {
  private ticking = false
  private readonly holds: LoopHolds
  private readonly stopChecks: LoopStopChecks
  private readonly goals: LoopGoalJudging
  private readonly visibility = new LoopBoardVisibility()
  private readonly notifyFinished: (loopName: string, body: string) => void
  private readonly outputMatchHost: OutputMatchHost = {
    fire: (...args) => this.fire(...args),
    saveState: (...args) => this.saveState(...args),
    resolveTabIds: (loop) => resolveLoopTabIds(this.store, loop),
    pause: (automation, loop, state) =>
      this.store.updateAutomation(automation.id, { enabled: false, loop: { ...loop, state } })
  }

  constructor(
    private readonly store: LoopStore,
    private readonly terminals: LoopTerminals | null,
    notifyHeld: (loopName: string) => void = notifyLoopHeldByDefault,
    opts: LoopStopChecksOptions & { judge?: LoopGoalJudge } = {}
  ) {
    this.holds = new LoopHolds(notifyHeld)
    this.stopChecks = new LoopStopChecks(store, opts)
    this.notifyFinished = opts.notifyFinished ?? notifyLoopFinishedByDefault
    this.goals = new LoopGoalJudging(
      store,
      {
        fire: (...args) => this.fire(...args),
        saveState: (...args) => this.saveState(...args),
        resolveTabIds: (loop) => resolveLoopTabIds(this.store, loop)
      },
      opts.judge
    )
  }

  /** Renderer heartbeat: whether a window shows this worktree's Board right now. */
  setBoardVisible(worktreeId: string, senderId: string, visible: boolean, now = Date.now()): void {
    this.visibility.report(worktreeId, senderId, visible, now)
  }

  private timer: ReturnType<typeof setInterval> | null = null

  start(): void {
    // Why: "@Team A" relays resolve Board groups from the persisted boards, the
    // same source the renderer writes, so membership never needs syncing.
    setCustomGroupResolver((name, worktreeId) =>
      boardGroupTabIdsByName(this.store.getUI().boardsByWorktree, name, worktreeId)
    )
    this.timer ??= setInterval(() => {
      void this.tick()
    }, LOOP_TICK_MS)
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  /** "Run now" and renderer on-idle fires. A loop relays into board consoles; it
   *  must never fall through to the dispatch path that launches a new agent. */
  async runNow(automation: Automation): Promise<AutomationRun> {
    const run = automation.enabled ? await this.fireFromRequest(automation) : null
    if (!run) {
      throw new Error('loop_not_admitted')
    }
    return run
  }

  /** Renderer-observed fires (on-idle) and "Run now" from the UI. */
  async fireFromRequest(automation: Automation, now = Date.now()): Promise<AutomationRun | null> {
    const loop = normalizeAutomationLoop(automation.loop)
    if (!loop || !loopContextAllowed(loop, loopWorkspaces(this.store))) {
      return null
    }
    if (
      loopTimeUp(loop, automation.createdAt, now) ||
      this.retireIfGoalCardDone(automation, loop, now)
    ) {
      return null
    }
    const minGap = loop.trigger.kind === 'on-idle' ? loop.trigger.debounceMs : 0
    // Why: two windows can observe the same idle transition; the gap dedupes them.
    if (!admitLoopFire(loop.state, now, minGap)) {
      return null
    }
    const instruction = loopInstruction(loop.trigger, automation.prompt)
    return await this.fire(automation, loop, now, instruction, loop.state)
  }

  /** Main-side triggers: output-match and goal. Called from the service tick. */
  async tick(now = Date.now()): Promise<void> {
    if (this.ticking || !this.terminals) {
      return
    }
    this.ticking = true
    try {
      for (const automation of this.store.listAutomations()) {
        const loop = normalizeAutomationLoop(automation.loop)
        if (
          !automation.enabled ||
          !loop ||
          loop.state.paused ||
          loop.state.retiredAt !== null ||
          !loopContextAllowed(loop, loopWorkspaces(this.store))
        ) {
          continue
        }
        if (loopTimeUp(loop, automation.createdAt, now)) {
          this.saveState(automation, loop, {
            ...loop.state,
            retiredAt: now,
            lastResult: 'Time limit reached; loop finished.'
          })
          continue
        }
        if (this.retireIfGoalCardDone(automation, loop, now)) {
          continue
        }
        const visible = loopVisibleWorkspaceIds(this.store, loop).some((id) =>
          this.visibility.isVisible(id, now)
        )
        try {
          if (await this.stopChecks.tick(automation, loop, now, this.terminals)) {
            continue
          }
          // "Keep running behind other tabs" off: the loop waits with its Board, then catches up.
          if (!visible && !loopRunsInBackground(loop)) {
            continue
          }
          if (loop.trigger.kind === 'on-output-match') {
            await tickOutputMatch(this.outputMatchHost, this.terminals, automation, loop, now)
          } else if (loop.trigger.kind === 'goal') {
            await this.goals.tick(automation, loop, now, this.terminals)
          } else if (loop.trigger.kind === 'on-idle') {
            await this.tickHiddenIdle(automation, loop, now, visible)
          } else if (
            loop.trigger.kind === 'schedule' &&
            scheduleDue(loop.state, automation.createdAt, now, loop.trigger.everyMs)
          ) {
            await this.fire(automation, loop, now, automation.prompt, loop.state)
          }
        } catch (error) {
          console.error('[board-loops] loop tick failed', automation.id, error)
        }
      }
    } finally {
      this.ticking = false
    }
  }

  /** Goal-card stop: retires the loop once every criterion on its goal card is checked. */
  private retireIfGoalCardDone(automation: Automation, loop: AutomationLoop, now: number): boolean {
    const cardId = loop.stopGoalCardId
    if (
      !cardId ||
      !goalCardComplete(
        this.store.getUI().boardsByWorktree,
        cardId,
        loopContextWorkspace(loop) ?? ''
      )
    ) {
      return false
    }
    this.saveState(automation, loop, {
      ...loop.state,
      retiredAt: now,
      lastResult: 'Goal card complete; loop finished.'
    })
    this.notifyFinished(
      automation.name,
      'Every criterion on its goal card is checked, so the loop stopped.'
    )
    return true
  }

  /** On-idle while the Board is hidden (the renderer observer covers it when visible). */
  private async tickHiddenIdle(
    automation: Automation,
    loop: AutomationLoop,
    now: number,
    visible: boolean
  ): Promise<void> {
    // Scoped loops are sampled once in main, including while a board is visible.
    if (loop.trigger.kind !== 'on-idle' || (visible && !loop.scope)) {
      this.visibility.resetIdle(automation.id)
      return
    }
    const tabIds = resolveLoopTabIds(this.store, loop)
    const working = await anyWorking(this.terminals, tabIds)
    const { debounceMs } = loop.trigger
    if (
      this.visibility.stepIdle(automation.id, working, now, debounceMs) &&
      admitLoopFire(loop.state, now, debounceMs)
    ) {
      await this.fire(automation, loop, now, automation.prompt, loop.state)
    }
  }

  private async fire(
    automation: Automation,
    loop: AutomationLoop,
    now: number,
    instruction: string,
    baseState: AutomationLoopState,
    /** Output match: only the consoles that matched, not the whole target. */
    onlyTabIds?: readonly string[]
  ): Promise<AutomationRun> {
    const run = this.store.createAutomationRun(automation, now, loop.trigger.kind)
    const resolved = resolveLoopTabIds(this.store, loop)
    const tabIds = onlyTabIds ? onlyTabIds.filter((id) => resolved.includes(id)) : resolved
    const admission = checkExecutionAdmission('agent-run')
    const blocked = !admission.allowed
    let error: string | null = null
    let delivered = 0
    let agentMissing = false
    let waitingOnYou = false
    if (!this.terminals) {
      error = 'Board terminal access is not connected.'
    } else if (!admission.allowed) {
      error = admission.message ?? 'Autonomous runs are paused.'
    } else if (tabIds.length === 0) {
      error = 'The loop target has no consoles.'
    } else {
      for (const tabId of tabIds) {
        try {
          if (loop.scope && !resolveLoopTabIds(this.store, loop).includes(tabId)) {
            error = 'Console moved outside the saved execution scope.'
            continue
          }
          const status = await this.terminals.deliver(tabId, instruction)
          if (status === 'sent') {
            delivered += 1
          } else {
            agentMissing ||= status === 'no-agent' || status === 'no-terminal'
            waitingOnYou ||= status === 'permission'
            error = DELIVERY_ERROR[status]
          }
        } catch (sendError) {
          error = sendError instanceof Error ? sendError.message : String(sendError)
        }
      }
      if (delivered === 0) {
        error ??= 'No target console is running.'
      }
    }
    const heldNow = delivered === 0 && waitingOnYou
    this.holds.track(automation.id, automation.name, heldNow)
    const lastResult =
      delivered > 0
        ? `Sent to ${delivered} of ${tabIds.length} console(s).`
        : heldNow
          ? HELD_RESULT
          : error
    // Why: a skipped fire still counts toward the gap so a stuck target can't spin.
    this.saveState(automation, loop, {
      ...baseState,
      runCount: baseState.runCount + (delivered > 0 ? 1 : 0),
      lastFiredAt: heldFiredAt(loop.trigger, now, heldNow),
      lastResult,
      ...(delivered > 0 ? stopStateAfterRun(loop, baseState.runCount + 1, now, lastResult) : {})
    })
    return this.store.updateAutomationRun({
      runId: run.id,
      status:
        delivered > 0
          ? 'completed'
          : blocked || !this.terminals || agentMissing
            ? 'skipped_unavailable'
            : 'dispatch_failed',
      workspaceId: loopContextWorkspace(loop),
      terminalSessionId: tabIds[0] ?? null,
      error: delivered > 0 ? null : error
    })
  }

  private saveState(
    automation: Automation,
    loop: AutomationLoop,
    state: AutomationLoopState
  ): void {
    this.store.updateAutomation(automation.id, { loop: { ...loop, state } })
  }
}
