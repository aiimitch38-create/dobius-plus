import { randomUUID } from 'node:crypto'
import type {
  LiveDelegateResult,
  OpenAiLiveErrorKind,
  OpenAiLiveFailure
} from '../../shared/speech-types'
import type { AdamProgressStep } from '../../shared/adam-progress'
import { liveProgressThrottle, type AdamProgressThrottle } from './adam-progress'
import { logLiveVoiceProblem } from './live-voice-log'
import { LiveQuickTurns } from './live-voice-quick-turns'
import { LIVE_METER_TICK_MS } from './live-voice-meter'
import { liveVoiceFailure } from './openai-live-session'
import { LiveReconnectHold, waitUntilFree } from './live-voice-reconnect-hold'
import {
  LIVE_CAP_FORCE_END_MS,
  LIVE_CAP_REACHED_TEXT,
  LIVE_CAP_WARNING_TEXT,
  LIVE_SETUP_RESERVE_SEC,
  LIVE_QUEUE_WAIT_MS,
  LIVE_STILL_WORKING_TEXT,
  type LiveVoiceCallsDeps,
  SETUP_NOT_BILLED
} from './live-voice-calls-types'
import { speakableReply, spokenFor } from './live-voice-spoken'
import {
  callLinesOf,
  delegationIdOf,
  LIVE_CALL_LINES_MAX,
  type LiveDelegation,
  liveTranscriptRow,
  liveVoiceMessage
} from './live-voice-message'

const LIVE_REQUEST_MAX_CHARS = 4_000

/**
 * Main's side of an OpenAI Live call: the spend meter and cap, the delegated
 * requests to ADAM, and the transcript rows. The window owns the audio; main
 * owns every decision that costs money or reaches ADAM.
 */
export class LiveVoiceCalls {
  private ownerId: number | null = null
  private timer: unknown = null
  private delegation: LiveDelegation | null = null
  private warnedDay: string | null = null
  // Why a token per call: transcript row ids are `live:<call>:<item>:<role>`,
  // stable within a call so a resent line is saved once.
  private callToken = ''
  private reserved: { seconds: number; day: string } | null = null
  private capReachedAt: number | null = null
  private forceAttempts = 0
  private readonly quickTurns: LiveQuickTurns | null
  // Why a generation: "stop" must also stop quick work that holds no ADAM turn.
  private stopGeneration = 0
  private quickInFlight = 0
  private readonly log: (source: string, text: string) => void
  private readonly progressNotes: AdamProgressThrottle
  private readonly reconnectHold: LiveReconnectHold
  private queued = false

  constructor(private readonly deps: LiveVoiceCallsDeps) {
    this.log = deps.log ?? logLiveVoiceProblem
    this.reconnectHold = new LiveReconnectHold(deps.notify, this.log)
    this.progressNotes = liveProgressThrottle(deps.notify, () => this.delegation, deps.now)
    this.quickTurns = deps.quickHands
      ? new LiveQuickTurns({
          hands: deps.quickHands,
          appendThread: deps.appendThread,
          log: this.log,
          now: deps.now
        })
      : null
  }

  get activeOwnerId(): number | null {
    return this.ownerId
  }

  /**
   * Null when a new call may start, with its setup charge already saved;
   * the refusal otherwise. Every null is followed by callStarted or setupFailed.
   */
  reserveStart(): OpenAiLiveFailure | null {
    const meter = this.deps.meter
    if (!meter.available) {
      return liveVoiceFailure('meter-unavailable')
    }
    if (meter.status(this.deps.capUsd()).overCap) {
      return liveVoiceFailure('over-cap')
    }
    const day = meter.reserve(LIVE_SETUP_RESERVE_SEC)
    if (!day) {
      return liveVoiceFailure('meter-unavailable')
    }
    this.reserved = { seconds: LIVE_SETUP_RESERVE_SEC, day }
    return null
  }

  /** No call came of the reserved start; the charge stays unless never billed. */
  setupFailed(kind: OpenAiLiveErrorKind): void {
    if (this.reserved && SETUP_NOT_BILLED.has(kind)) {
      this.deps.meter.release(this.reserved.seconds, this.reserved.day)
    }
    this.reserved = null
  }

  /**
   * Returns the call's token; every later call IPC must carry it. The caller
   * registers the owner, then calls tick() so the first notice can reach it.
   */
  callStarted(ownerId: number): string {
    if (this.ownerId !== null) {
      this.callEnded(this.ownerId)
    }
    if (this.delegation && this.delegation.ownerId !== ownerId) {
      // A different window's call: the old one's ADAM turn has no listener.
      this.cancelDelegation(this.delegation.ownerId)
    }
    this.reconnectHold.legStarted(ownerId)
    this.ownerId = ownerId
    this.callToken = randomUUID()
    this.quickTurns?.reset()
    this.capReachedAt = null
    this.forceAttempts = 0
    this.deps.meter.start(this.reserved?.seconds ?? 0)
    this.reserved = null
    const timer = (this.deps.setInterval ?? ((run, ms) => setInterval(run, ms)))(
      () => this.tick(),
      LIVE_METER_TICK_MS
    )
    ;(timer as { unref?: () => void } | null)?.unref?.()
    this.timer = timer
    return this.callToken
  }

  /** Session events the window saw on the data channel. */
  report(ownerId: number, event: unknown): boolean {
    if (ownerId !== this.ownerId) {
      return false
    }
    const type = event && typeof event === 'object' ? (event as { type?: unknown }).type : undefined
    if (type === 'paused') {
      this.deps.meter.setStandby(true)
    } else if (type === 'resumed') {
      this.deps.meter.setStandby(false)
    } else if (type === 'closed') {
      // Why only on the window's word: a leg it is about to replace keeps ADAM working.
      this.callEnded(ownerId, (event as { reconnecting?: unknown }).reconnecting === true)
    } else {
      return false
    }
    return true
  }

  /** The call is over (hung up, dropped, or its window closed). */
  callEnded(ownerId: number, reconnecting = false): void {
    if (ownerId !== this.ownerId) {
      return
    }
    this.ownerId = null
    if (this.timer !== null) {
      ;(this.deps.clearInterval ?? ((t) => clearInterval(t as NodeJS.Timeout)))(this.timer)
      this.timer = null
    }
    this.deps.meter.stop()
    const current = this.delegation
    if (!reconnecting || current?.ownerId !== ownerId) {
      this.cancelDelegation(ownerId)
      return
    }
    // Why not cancel now: the window said it is reconnecting this call. A
    // hang-up, window loss or new window cancels at once.
    this.stopGeneration += 1
    this.quickTurns?.dropPending()
    this.reconnectHold.keep(
      () => this.ownerId === null && this.delegation === current && this.cancelDelegation(ownerId)
    )
  }

  tick(): void {
    if (this.ownerId === null) {
      return
    }
    this.reconnectHold.flush(this.ownerId)
    const status = this.deps.meter.status(this.deps.capUsd())
    if (status.overCap) {
      // Why every tick: a window that missed the first notice still hangs up.
      this.deps.notify({ kind: 'cap-reached', text: LIVE_CAP_REACHED_TEXT })
      const now = (this.deps.now ?? Date.now)()
      this.capReachedAt ??= now
      if (now - this.capReachedAt >= LIVE_CAP_FORCE_END_MS) {
        this.forceAttempts += 1
        console.warn(
          `[jarvis-live] cap reached and the call is still open; ending it (try ${this.forceAttempts})`
        )
        this.deps.forceEnd?.(this.forceAttempts)
      }
      return
    }
    if (status.nearCap && this.warnedDay !== status.day) {
      this.warnedDay = status.day
      this.deps.notify({ kind: 'cap-warning', text: LIVE_CAP_WARNING_TEXT })
    }
  }

  async delegate(ownerId: number, payload: unknown): Promise<LiveDelegateResult> {
    if (ownerId !== this.ownerId) {
      return { ok: false, error: 'No live call is open in this window.' }
    }
    const raw = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
    const request = typeof raw.request === 'string' ? raw.request.trim() : ''
    if (!request || request.length > LIVE_REQUEST_MAX_CHARS) {
      return { ok: false, error: 'The request was empty or too long.' }
    }
    const clock = this.deps.now ?? Date.now
    const startedAt = clock()
    const callToken = this.callToken
    const generation = this.stopGeneration
    const isCurrent = (): boolean =>
      this.ownerId === ownerId && this.callToken === callToken && this.stopGeneration === generation
    const windowLines = callLinesOf(raw.callLines)
    // Why now: what was on screen when Carson asked, not after any wait below.
    const lookingAt = this.deps.lookingAt()
    const timing = {
      outcome: 'error',
      quickMs: null as number | null,
      adamMs: null as number | null
    }
    let token: symbol | null = null
    try {
      // Why before the busy check: a quick hand never touches ADAM's turn, so it
      // may answer while he works on something else.
      if (this.quickTurns) {
        const quickStart = clock()
        this.quickInFlight += 1
        const quick = await this.quickTurns
          .tryAnswer(request, callToken, isCurrent, windowLines)
          .finally(() => {
            this.quickInFlight -= 1
          })
        timing.quickMs = clock() - quickStart
        if (quick) {
          timing.outcome = quick.outcome
          return quick.result
        }
      }
      // Why wait, not refuse: Carson's second request goes in line behind the
      // first (or a typed Board turn) instead of being dropped. One waits; a
      // third is refused. It never cancels or interrupts ADAM.
      if (this.delegation || this.deps.isAdamBusy()) {
        const free = this.queued ? false : await this.waitForAdam(isCurrent)
        if (!isCurrent()) {
          return { ok: true, kind: 'cancelled', speak: '' }
        }
        if (!free) {
          timing.outcome = 'busy'
          return { ok: true, kind: 'error', speak: LIVE_STILL_WORKING_TEXT }
        }
      }
      token = Symbol('live-delegation')
      const delegationId = delegationIdOf(raw.delegationId)
      this.delegation = { ownerId, token, delegationId, callToken }
      this.progressNotes.reset()
      const adamStart = clock()
      const lines = this.quickTurns?.contextLines(windowLines, LIVE_CALL_LINES_MAX) ?? windowLines
      const result = await this.deps.ask(liveVoiceMessage(request, lookingAt, lines), {
        source: 'voice',
        said: request
      })
      timing.adamMs = clock() - adamStart
      timing.outcome = 'adam'
      // Why re-check after the await: a hang-up or a new call while ADAM
      // worked means nobody is listening for this answer any more.
      // A "stop" clears the token: even an answer that finished meanwhile
      // must not be spoken.
      if (this.delegation?.token !== token) {
        return { ok: true, kind: 'cancelled', speak: '' }
      }
      if (this.ownerId !== ownerId || this.callToken !== callToken) {
        // The leg that asked dropped while ADAM worked. Same window: keep the
        // answer for the leg that replaced it (or the one still connecting).
        if (result.kind !== 'cancelled') {
          const verbatim = this.deps.wordForWord?.() === true
          this.reconnectHold.hold(ownerId, speakableReply(result.text), verbatim, startedAt)
          this.reconnectHold.flush(this.ownerId)
        }
        return { ok: true, kind: 'cancelled', speak: '' }
      }
      const speak = spokenFor(result, this.deps.wordForWord?.() === true)
      return { ok: true, kind: result.kind, speak }
    } finally {
      if (token && this.delegation?.token === token) {
        this.delegation = null
      }
      const quick = timing.quickMs === null ? '' : ` quick=${timing.quickMs}ms`
      const adam = timing.adamMs === null ? '' : ` hermes=${timing.adamMs}ms`
      this.log('timing', `${timing.outcome} ${clock() - startedAt}ms${quick}${adam}`)
    }
  }

  private async waitForAdam(isCurrent: () => boolean): Promise<boolean> {
    this.queued = true
    const busy = (): boolean => this.delegation !== null || this.deps.isAdamBusy()
    const waitMs = this.deps.queueWaitMs ?? LIVE_QUEUE_WAIT_MS
    return waitUntilFree(busy, isCurrent, waitMs, this.deps.now).finally(() => {
      this.queued = false
    })
  }

  /** ADAM's progress on his running turn: passed on only while it is this call's named request. */
  progress(step: AdamProgressStep): void {
    if (this.delegation?.delegationId && this.delegation.ownerId === this.ownerId) {
      this.progressNotes.offer(step)
    }
  }

  /** Carson said stop, or the call ended: drop ADAM's work for this call only. */
  cancelDelegation(ownerId: number): boolean {
    const current = this.delegation
    this.reconnectHold.drop(ownerId)
    const ownsAdamTurn = current !== null && current.ownerId === ownerId
    if (!ownsAdamTurn && ownerId !== this.ownerId) {
      return false
    }
    // Quick work in flight sees the new generation before its next write.
    this.stopGeneration += 1
    this.quickTurns?.dropPending()
    const stoppedQuick = this.quickInFlight > 0
    if (!ownsAdamTurn) {
      return stoppedQuick
    }
    this.delegation = null
    this.deps.cancelAdam()
    return true
  }

  /** A spoken line ADAM never saw (small talk), kept in his thread. */
  async recordTranscript(ownerId: number, payload: unknown): Promise<boolean> {
    if (ownerId !== this.ownerId) {
      return false
    }
    const row = liveTranscriptRow(this.callToken, payload)
    if (!row) {
      return false
    }
    try {
      await this.deps.appendThread(row)
      return true
    } catch (error) {
      // Why caught: the store rejects a failed disk write (the row stays in
      // memory and the window is told) or a bad row; the call goes on.
      console.warn('[jarvis-live] transcript row not saved:', error)
      return false
    }
  }
}
