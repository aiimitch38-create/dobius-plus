import type { RuntimeTerminalAgentStatus, RuntimeTerminalRead } from '../../shared/runtime-types'

// Why three states: bytes written to a PTY only prove the text was typed.
// 'confirmed' needs the terminal read back showing the text AND its agent working.
export type SendReceipt = {
  card: string
  handle: string
  sentAt: string
  state: 'confirmed' | 'failed' | 'typed'
  confirmedAt: string | null
  arrived: boolean
  started: boolean
  waitedMs: number
}

type Call = <T>(method: string, params: unknown) => Promise<{ result: T }>

const POLL_MS = 500
const NEEDLE_CHARS = 24
const squash = (value: string): string => value.replace(/\s+/g, '')

// ponytail: matches the first 24 non-space characters against the raw tail, so a
// line wrap cannot hide it. Styling codes inside the echoed text can; switch to
// the rendered screen read if that shows up as false FAILED receipts.
export function textArrived(tail: string[], text: string): boolean {
  const needle = squash(text).slice(0, NEEDLE_CHARS)
  return needle.length > 0 && squash(tail.join('')).includes(needle)
}

export async function confirmDelivery(args: {
  call: Call
  card: string
  handle: string
  text: string
  sentAt: number
  timeoutMs: number
}): Promise<SendReceipt> {
  const { call, card, handle, text, sentAt, timeoutMs } = args
  let arrived = false
  let started = false
  for (;;) {
    const [read, status] = await Promise.all([
      call<{ terminal: RuntimeTerminalRead }>('terminal.read', { terminal: handle, limit: 200 }),
      call<{ agentStatus: RuntimeTerminalAgentStatus }>('terminal.agentStatus', {
        terminal: handle
      })
    ])
    // Why latched: a busy agent scrolls the echo away and can finish between polls.
    arrived ||= textArrived(read.result.terminal.tail, text)
    started ||= status.result.agentStatus.status === 'working'
    const waitedMs = Date.now() - sentAt
    const confirmed = arrived && started
    if (confirmed || waitedMs >= timeoutMs) {
      return {
        card,
        handle,
        sentAt: new Date(sentAt).toISOString(),
        state: confirmed ? 'confirmed' : 'failed',
        confirmedAt: confirmed ? new Date().toISOString() : null,
        arrived,
        started,
        waitedMs
      }
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(POLL_MS, timeoutMs - waitedMs)))
  }
}

export function formatSendReceipt(receipt: SendReceipt, title: string, bytes: number): string {
  const where = `card "${title}" (${receipt.handle})`
  if (receipt.state === 'typed') {
    return `TYPED, NOT SENT: ${bytes} bytes are in the input line of ${where}; Enter was not pressed (no --enter).`
  }
  if (receipt.state === 'confirmed') {
    return `CONFIRMED: ${where} shows the text and its agent started. Sent ${receipt.sentAt}, confirmed ${receipt.confirmedAt} (${receipt.waitedMs} ms).`
  }
  const missing = [
    receipt.arrived ? null : 'the text was not seen when the terminal was read back',
    receipt.started ? null : 'its agent did not start working'
  ]
    .filter(Boolean)
    .join(' and ')
  return `FAILED to confirm after ${receipt.waitedMs} ms: ${bytes} bytes were typed into ${where} at ${receipt.sentAt}, but ${missing}. Do not report this as sent. Check it with \`dobius terminal read --terminal ${receipt.handle}\`.`
}
