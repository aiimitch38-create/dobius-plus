import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Selectors from '../selectors'

const resolveCurrentWorktreeSelectorMock = vi.hoisted(() => vi.fn())
const printResultMock = vi.hoisted(() => vi.fn())

vi.mock('../format', () => ({ printResult: printResultMock }))
vi.mock('../selectors', async (importOriginal) => ({
  ...(await importOriginal<typeof Selectors>()),
  resolveCurrentWorktreeSelector: resolveCurrentWorktreeSelectorMock
}))

import { BOARD_HANDLERS, formatConsoles } from './board'

describe('board consoles text output', () => {
  it('shows the live handle, agent, role and title for a running console', () => {
    expect(
      formatConsoles([
        {
          tabId: 'tab-1',
          title: 'Builder 1',
          role: 'worker:lead-acme',
          agent: 'codex',
          handle: 'term_a',
          running: true
        }
      ])
    ).toBe('tab-1  term_a  codex  worker:lead-acme  Builder 1')
  })

  it('says "not running" when the card has no live terminal', () => {
    expect(
      formatConsoles([
        {
          tabId: 'tab-2',
          title: 'Idle',
          role: null,
          agent: 'claude',
          handle: null,
          running: false
        },
        {
          tabId: 'tab-3',
          title: 'Exited',
          role: null,
          agent: null,
          handle: 'term_x',
          running: false
        }
      ])
    ).toBe('tab-2  not running  claude  -  Idle\ntab-3  not running  -  -  Exited')
  })

  it('says "pane unclear" when several panes are live and none is focused', () => {
    expect(
      formatConsoles([
        {
          tabId: 'tab-5',
          title: 'Split',
          role: null,
          agent: 'codex',
          handle: null,
          running: true,
          paneUnclear: true
        }
      ])
    ).toBe('tab-5  pane unclear  codex  -  Split')
  })

  it('still prints rows from an older runtime that has no live fields', () => {
    expect(formatConsoles([{ tabId: 'tab-4', title: 'Old', role: null }])).toBe(
      'tab-4  unknown  -  -  Old'
    )
  })
})

describe('board send', () => {
  const callMock = vi.fn()
  // The read-back after Enter: the text is on screen and the agent is working.
  const readBack = (method: string, tail = ['> hello'], status: string | null = 'working') =>
    method === 'terminal.read'
      ? { result: { terminal: { handle: 'term_live', tail } } }
      : method === 'terminal.agentStatus'
        ? { result: { agentStatus: { handle: 'term_live', isRunningAgent: true, status } } }
        : undefined

  beforeEach(() => {
    printResultMock.mockReset()
    resolveCurrentWorktreeSelectorMock.mockReset().mockResolvedValue('id:wt-1')
    callMock.mockReset().mockImplementation(async (method: string) => {
      if (method === 'board.resolveConsole') {
        return { result: { handle: 'term_live', title: 'Builder 1' } }
      }
      return (
        readBack(method) ?? {
          result: { send: { handle: 'term_live', accepted: true, bytesWritten: 5 } }
        }
      )
    })
    process.exitCode = undefined
  })

  const send = (flags: [string, string | boolean][]) =>
    BOARD_HANDLERS['board send']({
      flags: new Map<string, string | boolean>(flags),
      client: { call: callMock, isRemote: false },
      cwd: '/repo',
      json: false
    } as never)

  it('looks the card up by title, then writes to its live handle', async () => {
    await send([
      ['card', 'Builder 1'],
      ['text', 'hello'],
      ['enter', true]
    ])
    expect(callMock.mock.calls.slice(0, 3)).toEqual([
      ['board.resolveConsole', { worktree: 'id:wt-1', card: 'Builder 1' }],
      // Guarded delivery: the text first, then Enter, each checked by the runtime.
      [
        'terminal.send',
        {
          terminal: 'term_live',
          text: 'hello',
          requireAgentStatus: 'sendable',
          client: { id: 'dobius-cli', type: 'desktop' }
        }
      ],
      [
        'terminal.send',
        {
          terminal: 'term_live',
          enter: true,
          requireAgentStatus: 'sendable',
          client: { id: 'dobius-cli', type: 'desktop' }
        }
      ]
    ])
    const formatter = printResultMock.mock.calls[0][2] as (value: unknown) => string
    const printed = printResultMock.mock.calls[0][0].result
    expect(printed.receipt).toMatchObject({
      card: 'Builder 1',
      handle: 'term_live',
      state: 'confirmed',
      arrived: true,
      started: true
    })
    expect(printed.receipt.confirmedAt).not.toBeNull()
    expect(formatter(printed)).toContain('CONFIRMED: card "Builder 1" (term_live)')
    expect(process.exitCode).toBeUndefined()
  })

  it('gives a FAILED receipt and exits 3 when the read-back never shows the agent starting', async () => {
    for (const [tail, status, words] of [
      [['> hello'], 'idle', 'its agent did not start working'],
      [['$ '], 'working', 'the text was not seen when the terminal was read back']
    ] as const) {
      process.exitCode = undefined
      printResultMock.mockReset()
      callMock.mockReset().mockImplementation(async (method: string) =>
        method === 'board.resolveConsole'
          ? { result: { handle: 'term_live', title: 'Builder 1' } }
          : (readBack(method, [...tail], status) ?? {
              result: { send: { handle: 'term_live', accepted: true, bytesWritten: 5 } }
            })
      )
      await send([
        ['card', 'Builder 1'],
        ['text', 'hello'],
        ['enter', true],
        ['confirm-timeout-ms', '40']
      ])
      const printed = printResultMock.mock.calls[0][0].result
      const formatter = printResultMock.mock.calls[0][2] as (value: unknown) => string
      expect(printed.receipt).toMatchObject({ state: 'failed', confirmedAt: null })
      expect(formatter(printed)).toContain('FAILED to confirm')
      expect(formatter(printed)).toContain(words)
      expect(formatter(printed)).toContain('Do not report this as sent')
      expect(process.exitCode).toBe(3)
    }
    process.exitCode = undefined
  })

  it('says TYPED, NOT SENT and reads nothing back without --enter', async () => {
    await send([
      ['card', 'Builder 1'],
      ['text', 'hello']
    ])
    const printed = printResultMock.mock.calls[0][0].result
    const formatter = printResultMock.mock.calls[0][2] as (value: unknown) => string
    expect(printed.receipt.state).toBe('typed')
    expect(formatter(printed)).toContain('TYPED, NOT SENT')
    expect(callMock.mock.calls.map(([method]) => method)).toEqual([
      'board.resolveConsole',
      'terminal.send'
    ])
  })

  it('refuses when no agent is running or it is on a permission prompt, and never presses Enter', async () => {
    for (const [refusedReason, words] of [
      ['no-agent', 'no agent is running in it'],
      ['permission', 'its agent is waiting on a permission prompt']
    ] as const) {
      callMock.mockReset().mockImplementation(async (method: string) =>
        method === 'board.resolveConsole'
          ? { result: { handle: 'term_live', title: 'Builder 1' } }
          : {
              result: {
                send: { handle: 'term_live', accepted: false, bytesWritten: 0, refusedReason }
              }
            }
      )
      await expect(
        send([
          ['card', 'Builder 1'],
          ['text', 'hello'],
          ['enter', true]
        ])
      ).rejects.toThrow(words)
      expect(callMock.mock.calls.filter(([method]) => method === 'terminal.send')).toHaveLength(1)
    }
  })

  it('says how much is typed when a long text is refused part-way', async () => {
    callMock.mockReset().mockImplementation(async (method: string) =>
      method === 'board.resolveConsole'
        ? { result: { handle: 'term_live', title: 'Builder 1' } }
        : {
            result: {
              send: {
                handle: 'term_live',
                accepted: false,
                bytesWritten: 16384,
                refusedReason: 'permission'
              }
            }
          }
    )
    const sending = send([
      ['card', 'Builder 1'],
      ['text', 'long text'],
      ['enter', true]
    ])
    await expect(sending).rejects.toThrow('The first 16384 bytes of the text are typed in')
    await expect(sending).rejects.toThrow('clear its input line before sending again')
    await expect(sending).rejects.not.toThrow('Nothing was sent')
  })

  it('waits for the pasted text to settle before the guarded Enter', async () => {
    const at: number[] = []
    callMock.mockReset().mockImplementation(async (method: string) => {
      if (method === 'board.resolveConsole') {
        return { result: { handle: 'term_live', title: 'Builder 1' } }
      }
      const reply = readBack(method)
      if (reply) {
        return reply
      }
      at.push(Date.now())
      return { result: { send: { handle: 'term_live', accepted: true, bytesWritten: 5 } } }
    })
    await send([
      ['card', 'Builder 1'],
      ['text', 'hello'],
      ['enter', true]
    ])
    expect(at).toHaveLength(2)
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(490)
  })

  it('says the text is typed but not submitted when the guard flips before Enter', async () => {
    let sends = 0
    callMock.mockReset().mockImplementation(async (method: string) => {
      if (method === 'board.resolveConsole') {
        return { result: { handle: 'term_live', title: 'Builder 1' } }
      }
      sends += 1
      return sends === 1
        ? { result: { send: { handle: 'term_live', accepted: true, bytesWritten: 5 } } }
        : {
            result: {
              send: {
                handle: 'term_live',
                accepted: false,
                bytesWritten: 0,
                refusedReason: 'permission'
              }
            }
          }
    })
    await expect(
      send([
        ['card', 'Builder 1'],
        ['text', 'hello'],
        ['enter', true]
      ])
    ).rejects.toThrow('Enter was not pressed')
  })

  it('accepts the card:<title> spelling and an explicit --worktree', async () => {
    await send([
      ['card', 'card:Builder 1'],
      ['text', 'hello'],
      ['worktree', 'id:wt-9']
    ])
    expect(callMock).toHaveBeenCalledWith('board.resolveConsole', {
      worktree: 'id:wt-9',
      card: 'Builder 1'
    })
    // Without --enter the text is typed and nothing presses Enter.
    expect(callMock.mock.calls.filter(([method]) => method === 'terminal.send')).toEqual([
      [
        'terminal.send',
        {
          terminal: 'term_live',
          text: 'hello',
          requireAgentStatus: 'sendable',
          client: { id: 'dobius-cli', type: 'desktop' }
        }
      ]
    ])
  })

  it('passes a card id through unchanged (the runtime matches ids before titles)', async () => {
    await send([
      ['card', 'card-9f2c'],
      ['text', 'hello']
    ])
    expect(callMock).toHaveBeenCalledWith('board.resolveConsole', {
      worktree: 'id:wt-1',
      card: 'card-9f2c'
    })
  })

  it('writes to no terminal when the card cannot be resolved', async () => {
    callMock.mockRejectedValue(new Error('board_card_not_running: console card "Builder 1"'))
    await expect(
      send([
        ['card', 'Builder 1'],
        ['text', 'hello']
      ])
    ).rejects.toThrow('board_card_not_running')
    expect(callMock).toHaveBeenCalledTimes(1)
    expect(callMock).not.toHaveBeenCalledWith('terminal.send', expect.anything())
    expect(callMock).not.toHaveBeenCalledWith('terminal.resolveActive', expect.anything())
  })

  it('requires --card and --text', async () => {
    await expect(send([['text', 'hello']])).rejects.toThrow('Missing required --card')
    await expect(send([['card', 'Builder 1']])).rejects.toThrow('Missing required --text')
    expect(callMock).not.toHaveBeenCalled()
  })

  it('fails when the terminal refuses the text', async () => {
    callMock.mockImplementation(async (method: string) =>
      method === 'board.resolveConsole'
        ? { result: { handle: 'term_live', title: 'Builder 1' } }
        : { result: { send: { handle: 'term_live', accepted: false, bytesWritten: 0 } } }
    )
    await expect(
      send([
        ['card', 'Builder 1'],
        ['text', 'hello']
      ])
    ).rejects.toThrow('did not accept the text')
  })
})
