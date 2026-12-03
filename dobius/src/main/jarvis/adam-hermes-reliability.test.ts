import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdamHermesVoice } from './adam-hermes-voice'
import type { HermesDesktopEvent } from './hermes-desktop-rpc'

let client: AdamHermesVoice | undefined
afterEach(async () => {
  await client?.close()
  vi.useRealTimers()
})

async function harness(approve?: () => Promise<boolean>) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let emit!: (event: HermesDesktopEvent) => void
  const request = vi.fn(async (method: string) =>
    method === 'session.create' ? { session_id: 'adam-test' } : { status: 'streaming' }
  )
  client = new AdamHermesVoice({
    sessionFile: '/nonexistent/adam-reliability-session.json',
    runtime: () => ({ python: '/runtime/python', root: '/runtime', profileHome: '/profiles/adam' }),
    connect: (_runtime, onEvent) => {
      emit = onEvent
      return { ready: Promise.resolve(), request, close: async () => undefined }
    },
    turnTimeoutMs: 180_000,
    approve
  })
  const answer = client.ask('complete the work')
  await vi.waitFor(() =>
    expect(request).toHaveBeenCalledWith('prompt.submit', {
      session_id: 'adam-test',
      text: 'complete the work'
    })
  )
  return { answer, emit, request }
}

describe('Adam turn liveness', () => {
  it('delivers one final reply after repeated model and tool activity past three minutes', async () => {
    const h = await harness()
    const settled = vi.fn()
    void h.answer.then(settled)
    for (const type of ['tool.start', 'tool.complete', 'thinking.delta', 'message.delta']) {
      await vi.advanceTimersByTimeAsync(120_000)
      h.emit({ type, session_id: 'adam-test', payload: { name: 'terminal', text: 'progress' } })
    }
    expect(settled).not.toHaveBeenCalled()
    expect(h.request.mock.calls.some(([m]) => m === 'session.interrupt')).toBe(false)
    h.emit({
      type: 'message.complete',
      session_id: 'adam-test',
      payload: { status: 'complete', text: 'Done' }
    })
    await expect(h.answer).resolves.toEqual({ kind: 'answer', text: 'Done' })
    expect(settled).toHaveBeenCalledTimes(1)
  })

  it('still stops a silent turn despite foreign activity and unrelated status events', async () => {
    const h = await harness()
    await vi.advanceTimersByTimeAsync(120_000)
    h.emit({ type: 'tool.start', session_id: 'other', payload: { name: 'terminal' } })
    h.emit({ type: 'status.update', session_id: 'adam-test', payload: { kind: 'heartbeat' } })
    await vi.advanceTimersByTimeAsync(60_001)
    await expect(h.answer).resolves.toMatchObject({ kind: 'error' })
    await client!.close()
    expect(h.request.mock.calls.filter(([m]) => m === 'session.interrupt')).toHaveLength(1)
  })

  it('waits for approval, then resumes its silence deadline', async () => {
    let approve!: (value: boolean) => void
    const h = await harness(
      () =>
        new Promise((resolve) => {
          approve = resolve
        })
    )
    const respond = vi.fn()
    h.emit({
      type: 'approval.request',
      session_id: 'adam-test',
      payload: { command: 'review' },
      respond
    })
    await vi.advanceTimersByTimeAsync(300_000)
    expect(h.request.mock.calls.some(([m]) => m === 'session.interrupt')).toBe(false)
    approve(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(respond).toHaveBeenCalledWith({ choice: 'once' })
    await vi.advanceTimersByTimeAsync(180_001)
    await expect(h.answer).resolves.toMatchObject({ kind: 'error' })
  })
})
