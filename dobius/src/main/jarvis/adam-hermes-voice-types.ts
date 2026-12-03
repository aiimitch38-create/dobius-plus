// AdamHermesVoice's types, apart so adam-hermes-voice.ts stays one class.
import type { AdamProgressStep } from '../../shared/adam-progress'
import type { JarvisAskResult } from '../../shared/speech-types'
import type { AdamHermesRuntime } from './adam-hermes-runtime'
import type { HermesDesktopEvent, HermesRpc } from './hermes-desktop-rpc'

export type AdamHermesVoiceOptions = {
  sessionFile: string
  runtime?: () => AdamHermesRuntime | null | Promise<AdamHermesRuntime | null>
  connect?: (
    runtime: AdamHermesRuntime,
    onEvent: (event: HermesDesktopEvent) => void,
    onDisconnect: () => void
  ) => HermesRpc
  approve?: (command: string, description: string) => Promise<boolean>
  /** Maximum silence between model/tool progress events, rather than total turn time. */
  turnTimeoutMs?: number
  /** Budget for one context compaction; Hermes' own ceiling is 600s by default. */
  compactionTimeoutMs?: number
  /** Told when Hermes starts or stops compacting ADAM's context (a turn's, or an idle tidy). */
  onCompacting?: (compacting: boolean) => void
  /** What ADAM is doing in the running turn, as a fixed step (adam-progress.ts). */
  onProgress?: (step: AdamProgressStep) => void
}

export type AdamHermesTurn = {
  resolve: (result: JarvisAskResult) => void
  timer?: ReturnType<typeof setTimeout>
  compacting: boolean
}

/**
 * How hard ADAM thinks on one turn (Hermes /reasoning words). Why two: a live
 * call needs a fast answer; typed Board work and scheduled jobs a careful one.
 */
export type AdamEffort = 'low' | 'high'

export function adamEffortFor(source: string): AdamEffort {
  return source === 'voice' ? 'low' : 'high'
}

export const ADAM_TURN_TIMEOUT_TEXT =
  'ADAM went too long without answering, so Dobius+ stopped the request. Send your message again.'
export const ADAM_UNREACHABLE_TEXT =
  'Could not connect to Adam’s Hermes profile. Check that Hermes and the adam profile are installed and signed in.'
export const ADAM_COMPACTION_TIMEOUT_TEXT =
  'ADAM was tidying his memory for much longer than usual, so Dobius+ stopped the request. Send your message again.'

/**
 * ADAM's /reasoning word for one Hermes session, before every turn.
 * Why every turn, no cache: voice and the Board share one session
 * (adamEffortFor), and Hermes can re-derive effort (a resume, a model switch).
 * Why approval.pending first: it is a read-only RPC that waits for the agent
 * build, so the set lands on the built agent, not on a resume it would lose to.
 * Session-scoped: Hermes refuses an unknown session instead of going global.
 */
export class Effort {
  async apply(rpc: HermesRpc, sessionId: string, effort?: AdamEffort): Promise<void> {
    if (!effort) {
      return
    }
    await rpc.request('approval.pending', { session_id: sessionId }, 30_000).catch(() => undefined)
    const params = { session_id: sessionId, key: 'reasoning', value: effort }
    await rpc.request('config.set', params, 2_000).catch(() => undefined)
  }
}
