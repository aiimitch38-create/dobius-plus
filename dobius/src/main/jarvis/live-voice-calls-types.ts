import type {
  AdamLookingAt,
  AdamThreadRow,
  JarvisAskResult,
  LiveVoiceNotice,
  OpenAiLiveErrorKind
} from '../../shared/speech-types'
import type { AdamAskOptions } from './adam-conversation'
import type { QuickHandsDeps } from './live-voice-quick-hands'
import type { LiveVoiceMeter } from './live-voice-meter'

// The live call's fixed texts, limits and dependencies (split from live-voice-calls.ts).

export const LIVE_STILL_WORKING_TEXT =
  "I'm still working on the last thing. Ask me again when I'm done."
export const LIVE_CAP_REACHED_TEXT =
  "Today's live voice spending cap is reached, so this call is ending. You can still type to ADAM on the Board, or raise the cap in Settings, Voice."
// Why 15 seconds: creating a WebRTC session bills 15 seconds up front
// (design doc section 1.7), whether or not the call ever connects.
export const LIVE_SETUP_RESERVE_SEC = 15
// Why 3 minutes: ADAM's long turns run 40 s to 3 min; a request waiting longer is stale.
export const LIVE_QUEUE_WAIT_MS = 3 * 60_000
export const LIVE_QUEUE_POLL_MS = 250
// Why main can end the call: a window that misses or ignores the cap notice
// must not keep billing. One meter tick after the cap, main ends it.
export const LIVE_CAP_FORCE_END_MS = 15_000
// Refusals OpenAI (or main) gave before any session existed: never billed.
export const SETUP_NOT_BILLED: ReadonlySet<OpenAiLiveErrorKind> = new Set([
  'invalid-offer',
  'busy',
  'not-allowed',
  'not-ready',
  'no-key',
  'key-unreadable',
  'bad-key',
  'no-access',
  'no-billing',
  'rate-limited',
  'rejected',
  'over-cap',
  'meter-unavailable'
])

export const LIVE_CAP_WARNING_TEXT =
  "Heads up: about 80 percent of today's live voice budget is used."

export type LiveVoiceCallsDeps = {
  meter: LiveVoiceMeter
  capUsd: () => number
  /** Sends a notice to the window that owns the call. */
  notify: (notice: LiveVoiceNotice) => void
  ask: (text: string, options: AdamAskOptions) => Promise<JarvisAskResult>
  isAdamBusy: () => boolean
  cancelAdam: () => void
  lookingAt: () => AdamLookingAt | null
  appendThread: (row: AdamThreadRow) => Promise<void>
  /**
   * Ends the owning window's call without its help. Attempt 1, 2, ... so
   * the caller can escalate. The meter runs until the call is reported gone.
   */
  forceEnd?: (attempt: number) => void
  /** Instant local answers (terminals, usage) tried before ADAM; absent = ADAM only. */
  quickHands?: QuickHandsDeps
  /** The "Read ADAM's facts word for word" setting; absent = off. */
  wordForWord?: () => boolean
  /** Writes one line to the live voice log (defaults to the log file). */
  log?: (source: string, text: string) => void
  /** How long a second request waits in line for ADAM (tests); default LIVE_QUEUE_WAIT_MS. */
  queueWaitMs?: number
  now?: () => number
  setInterval?: (handler: () => void, ms: number) => unknown
  clearInterval?: (timer: unknown) => void
}
