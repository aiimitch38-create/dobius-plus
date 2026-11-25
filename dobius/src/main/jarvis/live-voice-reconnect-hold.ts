import type { LiveVoiceNotice } from '../../shared/speech-types'
import { LIVE_QUEUE_POLL_MS } from './live-voice-calls-types'

// Why 30 s: a dropped OpenAI leg reconnects within a few seconds; ADAM's turn
// (often 20-40 s) is kept that long so his answer reaches the new leg.
export const LIVE_RECONNECT_GRACE_MS = 30_000

/**
 * Keeps ADAM's turn alive through a dropped call leg, and holds an answer that
 * lands between legs until the same window's next leg can say it.
 */
export class LiveReconnectHold {
  private timer: ReturnType<typeof setTimeout> | null = null
  private held: { ownerId: number; text: string; verbatim: boolean; askedAt: number } | null = null

  constructor(
    private readonly notify: (notice: LiveVoiceNotice) => void,
    private readonly log: (source: string, text: string) => void
  ) {}

  /** A leg dropped while ADAM works; `expire` runs if no leg returns in time (true = it cancelled). */
  keep(expire: () => boolean): void {
    this.clear()
    const timer = setTimeout(() => {
      this.timer = null
      this.held = null
      if (expire()) {
        this.log('reconnect', 'no new leg in time; ADAM turn cancelled')
      }
    }, LIVE_RECONNECT_GRACE_MS)
    ;(timer as { unref?: () => void }).unref?.()
    this.timer = timer
  }

  /** A new leg started: stop the countdown; an answer for another window is dropped. */
  legStarted(ownerId: number): void {
    this.clear()
    if (this.held && this.held.ownerId !== ownerId) {
      this.held = null
    }
  }

  /** ADAM answered after his leg dropped. Why the countdown stays: it drops this if no leg comes back. */
  hold(ownerId: number, text: string, verbatim: boolean, askedAt: number): void {
    this.held = text ? { ownerId, text, verbatim, askedAt } : null
  }

  /** Stop or hang-up: a held answer for this window is never said. */
  drop(ownerId: number): void {
    if (this.held?.ownerId === ownerId) {
      this.held = null
    }
  }

  /** Says the held answer on the current leg, once. */
  flush(currentOwnerId: number | null): void {
    if (this.held === null || this.held.ownerId !== currentOwnerId) {
      return
    }
    const { text, verbatim, askedAt } = this.held
    this.held = null
    this.log('reconnect', 'ADAM answer kept across a reconnect')
    this.notify({
      kind: 'adam-says',
      text,
      answer: true,
      askedAt,
      ...(verbatim ? { verbatim } : {})
    })
  }

  private clear(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }
}

/**
 * Waits until `busy` is false: a second spoken request in line behind ADAM's
 * turn. False when the wait ran out or the call moved on (`isCurrent`).
 */
export async function waitUntilFree(
  busy: () => boolean,
  isCurrent: () => boolean,
  waitMs: number,
  now: () => number = Date.now
): Promise<boolean> {
  const until = now() + waitMs
  while (busy()) {
    if (!isCurrent() || now() >= until) {
      return false
    }
    await new Promise((resolve) => setTimeout(resolve, LIVE_QUEUE_POLL_MS))
  }
  // Why re-check: a long pause (sleep, a stalled main) can end the loop late.
  return isCurrent() && now() <= until
}
