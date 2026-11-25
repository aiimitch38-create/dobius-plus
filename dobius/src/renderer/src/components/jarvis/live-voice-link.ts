import type { LiveDelegateResult } from '../../../../shared/speech-types'
import type { LiveTranscriptLine, LiveVoiceApi } from './live-voice-call-types'

/**
 * The window's side of one call as main knows it: every message carries
 * the token main issued at connect, so a late message from an earlier call
 * never touches the call that replaced it. Without a token nothing is sent.
 */
export class LiveSessionLink {
  private token: string | null = null

  constructor(private readonly api: LiveVoiceApi) {}

  adopt(token: string | null): void {
    this.token = token
  }

  /** `token`: report for a call this link never adopted (a stale connect). */
  report(type: 'paused' | 'resumed' | 'closed', token = this.token, reconnecting = false): void {
    if (token) {
      const report = { type, callToken: token, ...(reconnecting ? { reconnecting } : {}) }
      void this.api.liveSessionReport(report).catch(() => undefined)
    }
  }

  /** Reports the call closed and forgets it. `reconnecting`: a new leg follows. */
  close(reconnecting = false): void {
    this.report('closed', this.token, reconnecting)
    this.token = null
  }

  transcript(line: LiveTranscriptLine): void {
    if (this.token) {
      void this.api.liveTranscript({ ...line, callToken: this.token }).catch(() => undefined)
    }
  }

  delegate(
    request: string,
    callLines: string[],
    delegationId: string | null = null
  ): Promise<LiveDelegateResult> {
    if (!this.token) {
      return Promise.resolve({ ok: false, error: 'no call' })
    }
    return this.api
      .liveDelegate({ request, callLines, callToken: this.token, delegationId })
      .catch((): LiveDelegateResult => ({ ok: false, error: 'unreachable' }))
  }

  /** Why sent without a token too: between legs main still holds ADAM's turn for this window. */
  cancel(): void {
    void this.api.liveCancel({ callToken: this.token ?? '' }).catch(() => undefined)
  }
}
