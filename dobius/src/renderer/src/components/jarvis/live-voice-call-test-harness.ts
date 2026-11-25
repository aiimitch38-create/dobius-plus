import { afterEach, beforeEach, vi } from 'vitest'
import type { LiveDelegateResult, OpenAiLiveSessionResult } from '../../../../shared/speech-types'
import type { LiveVoiceCall } from './live-voice-call'
import type { LiveVoiceApi, LiveVoiceSnapshot } from './live-voice-call-types'
import { LiveVoiceReportingCall } from './live-voice-reports'

// Shared setup for live-voice-call*.test.ts: fake peer, fake api, fake timers.
// Importers read the exported lets as live bindings; beforeEach resets them.
export type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }
export function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

class FakeChannel {
  readyState = 'open'
  sent: Record<string, unknown>[] = []
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: (() => void) | null = null
  close = vi.fn()
  send(data: string): void {
    this.sent.push(JSON.parse(data))
  }
  emit(event: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(event) })
  }
}

export class FakePeer {
  connectionState = 'new'
  label = ''
  channel = new FakeChannel()
  ontrack: ((event: { streams: readonly unknown[] }) => void) | null = null
  onconnectionstatechange: (() => void) | null = null
  addTrack = vi.fn()
  createOffer = vi.fn(async () => ({ sdp: 'v=0\r\nm=audio 9' }))
  setLocalDescription = vi.fn(async () => undefined)
  setRemoteDescription = vi.fn(async () => undefined)
  close = vi.fn()
  createDataChannel(label: string): FakeChannel {
    this.label = label
    return this.channel
  }
}

export let peers: FakePeer[] = []
export let track = { enabled: true, stop: vi.fn() }
export let connect: Deferred<OpenAiLiveSessionResult>
export let delegateReply: Deferred<LiveDelegateResult>
export let api: { [K in keyof LiveVoiceApi]: ReturnType<typeof vi.fn> }
export let snapshots: LiveVoiceSnapshot[] = []

export const OK: OpenAiLiveSessionResult = {
  ok: true,
  answerSdp: 'v=0\r\nanswer',
  sessionId: 's1',
  callToken: 'call-1'
}

export function makeCall(outputLevel?: () => number): LiveVoiceCall {
  // The app's call (the conductor's reports sit on top of the state machine).
  return new LiveVoiceReportingCall(
    {
      api: api as unknown as LiveVoiceApi,
      levelOf: outputLevel
        ? (stream) => (stream === 'remote' ? { read: outputLevel, dispose: () => undefined } : null)
        : undefined,
      createPeer: () => {
        const peer = new FakePeer()
        peers.push(peer)
        return peer
      },
      getMicrophone: async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }),
      playRemote: () => () => undefined,
      setTimeout: (handler, ms) => setTimeout(handler, ms) as unknown as number,
      clearTimeout: (timer) => clearTimeout(timer),
      // Why the old timings: these tests were written against them.
      settle: { quietMs: 500, maxMs: 2_000 }
    },
    (snapshot) => snapshots.push(snapshot)
  )
}

export const peer = (): FakePeer => peers.at(-1) as FakePeer
export const sentTypes = (): unknown[] => peer().channel.sent.map((event) => event.type)

export async function connected(call: LiveVoiceCall): Promise<void> {
  void call.start()
  await vi.advanceTimersByTimeAsync(0)
  connect.resolve(OK)
  await vi.advanceTimersByTimeAsync(0)
  peer().channel.emit({ type: 'session.started', expires_at: Date.now() / 1000 + 7200 })
}

beforeEach(() => {
  vi.useFakeTimers()
  peers = []
  snapshots = []
  track = { enabled: true, stop: vi.fn() }
  connect = deferred()
  delegateReply = deferred()
  api = {
    liveSessionConnect: vi.fn(() => connect.promise),
    liveSessionReport: vi.fn(async () => ({ ok: true })),
    liveDelegate: vi.fn(() => delegateReply.promise),
    liveCancel: vi.fn(async () => ({ ok: true })),
    liveTranscript: vi.fn(async () => ({ ok: true }))
  }
})

afterEach(() => {
  vi.useRealTimers()
})

/** A fresh connect promise, for a test that drives a second connect. */
export function resetConnect(): Deferred<OpenAiLiveSessionResult> {
  connect = deferred()
  return connect
}
