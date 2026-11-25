import type { LiveVoiceNotice } from '../../shared/speech-types'

// Why 30 s: a dropped OpenAI leg reconnects within a few seconds; ADAM's turn
// (often 20-40 s) is kept that long so his answer reaches the new leg.
export const LIVE_RECONNECT_GRACE_MS = 30_000

/**
 * Keeps ADAM's turn alive through a dropped call leg, and holds an answer that
 * lands between legs until the same window's next leg can say it.
 */
export class LiveReconnectHold {
  private timer: ReturnType<typeof setTimeout> | null = null
  private held: { ownerId: number; text: string; verbatim: boolean } | null = null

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
  hold(ownerId: number, text: string, verbatim: boolean): void {
    this.held = text ? { ownerId, text, verbatim } : null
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
    const { text, verbatim } = this.held
    this.held = null
    this.log('reconnect', 'ADAM answer kept across a reconnect')
    this.notify({ kind: 'adam-says', text, answer: true, ...(verbatim ? { verbatim } : {}) })
  }

  private clear(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }
}
