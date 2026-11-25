import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { MAX_WORKERS_PER_LEAD, MAX_WORKERS_TOTAL } from '../../../../shared/lead-caps'
import type { RuntimeBoardSpawnConsoleEvent } from '../../../../shared/runtime-client-events'
import { DobiusRuntimeService } from '../../dobius-runtime'
import type { RpcRequest } from '../core'
import { RpcDispatcher } from '../dispatcher'
import {
  BOARD_CONSOLE_METHODS,
  MAX_BOARD_CONSOLE_PROMPT_BYTES,
  spawnBoardConsole,
  type SpawnBoardConsoleInput
} from './board-consoles'

const WT = 'wt-1'

function consoleCard(i: number, role: string | null) {
  return {
    id: `c${i}`,
    kind: 'console',
    tabId: `tab-${i}`,
    title: `Console ${i}`,
    role,
    x: 0,
    y: 0
  }
}

type TestTerminal = {
  handle: string
  tabId: string
  ptyId: string | null
  connected: boolean
  leafId?: string
  originTabId?: string | null
}

function makeRuntime(
  cards: unknown[],
  delivered = true,
  terminals: TestTerminal[] = [],
  activeLeafByTab: Record<string, string> = {}
) {
  const emitClientEvent = vi.fn((_event: RuntimeBoardSpawnConsoleEvent) => ({ delivered }))
  const runtime = {
    getRuntimeId: () => 'test-runtime',
    showManagedWorktree: vi.fn(async (selector: string) => {
      if (selector === 'id:missing') {
        throw new Error('selector_not_found')
      }
      return { id: WT, path: '/repo/wt-1' }
    }),
    listTerminals: vi.fn(async (_selector: string, _limit?: number) => ({
      terminals,
      totalCount: terminals.length,
      truncated: false
    })),
    getTerminalTabActiveLeafId: (tabId: string) => activeLeafByTab[tabId] ?? null,
    getUIState: () => ({ boardsByWorktree: { [WT]: { cards, groups: [] } } }),
    // Why: spawnBoardConsole must go through the runtime's notify path (window
    // IPC + client event), never emitClientEvent alone.
    notifyBoardSpawnConsole: emitClientEvent
  }
  return { runtime: runtime as unknown as DobiusRuntimeService, emitClientEvent }
}

function makeRequest(method: string, params?: unknown): RpcRequest {
  return { id: 'req-1', authToken: 'tok', method, params }
}

const baseSpawn = {
  worktree: `id:${WT}`,
  agent: 'codex' as const,
  title: 'W1 · task-1',
  prompt: 'Do the thing',
  role: 'worker',
  leadId: 'lead-acme',
  taskId: 'task-1'
}

async function spawn(cards: unknown[], params: Record<string, unknown> = {}) {
  const { runtime, emitClientEvent } = makeRuntime(cards)
  const dispatcher = new RpcDispatcher({ runtime, methods: BOARD_CONSOLE_METHODS })
  const response = await dispatcher.dispatch(
    makeRequest('board.spawnConsole', { ...baseSpawn, ...params })
  )
  return { response, emitClientEvent }
}

describe('board.spawnConsole', () => {
  it('hands one boardSpawnConsole event to the runtime notify path and returns its requestId', async () => {
    const { response, emitClientEvent } = await spawn([consoleCard(1, 'worker:lead-acme')])
    expect(response.ok).toBe(true)
    const result = (
      response as {
        result: { requestId: string; worktreeId: string; role: string; delivered: boolean }
      }
    ).result
    expect(result.worktreeId).toBe(WT)
    expect(result.role).toBe('worker:lead-acme')
    expect(result.delivered).toBe(true)
    expect(emitClientEvent).toHaveBeenCalledTimes(1)
    expect(emitClientEvent).toHaveBeenCalledWith({
      type: 'boardSpawnConsole',
      requestId: result.requestId,
      worktreeId: WT,
      agent: 'codex',
      title: 'W1 · task-1',
      prompt: 'Do the thing',
      role: 'worker:lead-acme',
      leadId: 'lead-acme',
      taskId: 'task-1'
    })
  })

  it('refuses the 5th worker for one lead', async () => {
    const cards = Array.from({ length: MAX_WORKERS_PER_LEAD }, (_, i) =>
      consoleCard(i, 'worker:lead-acme')
    )
    const { response, emitClientEvent } = await spawn(cards)
    expect(response.ok).toBe(false)
    expect(JSON.stringify(response)).toContain('worker_cap_reached')
    expect(emitClientEvent).not.toHaveBeenCalled()
  })

  it('refuses the 7th worker overall even when this lead is under its own cap', async () => {
    const cards = [
      ...Array.from({ length: 3 }, (_, i) => consoleCard(i, 'worker:lead-acme')),
      ...Array.from({ length: MAX_WORKERS_TOTAL - 3 }, (_, i) =>
        consoleCard(10 + i, 'worker:lead-b')
      )
    ]
    const { response, emitClientEvent } = await spawn(cards)
    expect(response.ok).toBe(false)
    expect(JSON.stringify(response)).toContain('worker_cap_reached')
    expect(emitClientEvent).not.toHaveBeenCalled()
  })

  it('does not count lead consoles or other roles toward the worker caps', async () => {
    const cards = [
      ...Array.from({ length: 3 }, (_, i) => consoleCard(i, 'worker:lead-acme')),
      consoleCard(20, 'lead:lead-acme'),
      consoleCard(21, 'lead:lead-b'),
      consoleCard(22, 'review'),
      consoleCard(23, null)
    ]
    const { response } = await spawn(cards)
    expect(response.ok).toBe(true)
  })

  it('always allows a lead console, even at the worker cap', async () => {
    const cards = Array.from({ length: MAX_WORKERS_TOTAL }, (_, i) =>
      consoleCard(i, `worker:lead-${i % 2}`)
    )
    const { response, emitClientEvent } = await spawn(cards, {
      role: 'lead',
      agent: 'hermes',
      prompt: undefined,
      commandOverride: 'hermes -p lead-acme chat --tui'
    })
    expect(response.ok).toBe(true)
    expect(emitClientEvent.mock.calls[0][0]).toMatchObject({
      role: 'lead:lead-acme',
      commandOverride: 'hermes -p lead-acme chat --tui'
    })
    expect(emitClientEvent.mock.calls[0][0]).not.toHaveProperty('prompt')
  })

  it('allows one lead console per lead; only a card named for replacement may be superseded', async () => {
    const leadSpawn = { role: 'lead', agent: 'hermes', prompt: undefined }
    const second = await spawn([consoleCard(1, 'lead:lead-acme')], leadSpawn)
    expect(second.response.ok).toBe(false)
    expect(JSON.stringify(second.response)).toContain('lead_console_exists')
    expect(second.emitClientEvent).not.toHaveBeenCalled()

    const { runtime } = makeRuntime([consoleCard(1, 'lead:lead-acme')])
    await expect(
      spawnBoardConsole(runtime, {
        ...baseSpawn,
        agent: 'hermes',
        role: 'lead',
        prompt: undefined,
        replaceStaleCardIds: ['c1']
      })
    ).resolves.toMatchObject({ role: 'lead:lead-acme' })
  })

  it('drops replaceStaleCardIds from external RPC callers', async () => {
    const { response, emitClientEvent } = await spawn([consoleCard(1, 'lead:lead-acme')], {
      role: 'lead',
      agent: 'hermes',
      prompt: undefined,
      replaceStaleCardIds: ['c1']
    })
    expect(response.ok).toBe(false)
    expect(emitClientEvent).not.toHaveBeenCalled()
    const worker = await spawn([], { replaceStaleCardIds: ['c9'] })
    expect(worker.emitClientEvent.mock.calls[0][0]).not.toHaveProperty('replaceStaleCardIds')
  })

  it('refuses an unknown agent, a bad role, and a bad lead id', async () => {
    for (const bad of [
      { agent: 'bash' },
      { role: 'manager' },
      { leadId: 'Lead Acme; rm -rf' },
      { title: '   ' }
    ]) {
      const { response, emitClientEvent } = await spawn([], bad)
      expect(response.ok, JSON.stringify(bad)).toBe(false)
      expect(emitClientEvent).not.toHaveBeenCalled()
    }
  })

  it('accepts a full worker:<lead> role string from in-process callers', async () => {
    const { response, emitClientEvent } = await spawn([], { role: 'worker:lead-acme' })
    expect(response.ok).toBe(true)
    expect(emitClientEvent.mock.calls[0][0]).toMatchObject({ role: 'worker:lead-acme' })
  })

  it('reads promptFile in main and caps its size', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'board-consoles-'))
    const ok = join(dir, 'brief.md')
    writeFileSync(ok, '# Brief\nDo it.\n')
    const big = join(dir, 'big.md')
    writeFileSync(big, 'x'.repeat(MAX_BOARD_CONSOLE_PROMPT_BYTES + 1))

    const good = await spawn([], { prompt: undefined, promptFile: ok })
    expect(good.response.ok).toBe(true)
    expect(good.emitClientEvent.mock.calls[0][0]).toMatchObject({ prompt: '# Brief\nDo it.\n' })

    const tooBig = await spawn([], { prompt: undefined, promptFile: big })
    expect(tooBig.response.ok).toBe(false)
    expect(JSON.stringify(tooBig.response)).toContain('exceeds')

    const notFile = await spawn([], { prompt: undefined, promptFile: dir })
    expect(notFile.response.ok).toBe(false)

    const relative = await spawn([], { prompt: undefined, promptFile: 'brief.md' })
    expect(relative.response.ok).toBe(false)

    const both = await spawn([], { promptFile: ok })
    expect(both.response.ok).toBe(false)
  })

  it('reports delivered:false when the runtime has no receiver, and forwards replaceStaleCardIds', async () => {
    const { runtime, emitClientEvent } = makeRuntime([], false)
    const result = await spawnBoardConsole(runtime, {
      ...baseSpawn,
      agent: 'hermes',
      role: 'lead',
      prompt: undefined,
      replaceStaleCardIds: ['dead-1']
    })
    expect(result.delivered).toBe(false)
    expect(emitClientEvent.mock.calls[0][0]).toMatchObject({
      role: 'lead:lead-acme',
      replaceStaleCardIds: ['dead-1']
    })
  })

  it('fails when the worktree selector does not resolve', async () => {
    const { response, emitClientEvent } = await spawn([], { worktree: 'id:missing' })
    expect(response.ok).toBe(false)
    expect(emitClientEvent).not.toHaveBeenCalled()
  })
})

describe('DobiusRuntimeService.notifyBoardSpawnConsole', () => {
  const event: RuntimeBoardSpawnConsoleEvent = {
    type: 'boardSpawnConsole',
    requestId: 'req-x',
    worktreeId: WT,
    agent: 'hermes',
    title: 'Lead · lead-acme',
    role: 'lead:lead-acme',
    leadId: 'lead-acme'
  }

  it('is not delivered while no window is attached and no client listens', () => {
    const runtime = new DobiusRuntimeService()
    expect(runtime.notifyBoardSpawnConsole(event)).toEqual({ delivered: false })
  })

  it('sends through the window notifier and the client-event stream once a window is attached', () => {
    const runtime = new DobiusRuntimeService()
    const boardSpawnConsole = vi.fn()
    runtime.setNotifier({ boardSpawnConsole } as never)
    const seen: RuntimeBoardSpawnConsoleEvent[] = []
    const unsubscribe = runtime.onClientEvent((e) => {
      if (e.type === 'boardSpawnConsole') {
        seen.push(e)
      }
    })
    expect(runtime.notifyBoardSpawnConsole(event)).toEqual({ delivered: true })
    expect(boardSpawnConsole).toHaveBeenCalledWith(event)
    expect(seen).toEqual([event])
    unsubscribe()
    runtime.setNotifier(null)
    expect(runtime.notifyBoardSpawnConsole(event)).toEqual({ delivered: false })
  })
})

describe('board.listConsoles', () => {
  it('lists console cards with id, tabId, title and role', async () => {
    const { runtime } = makeRuntime([
      consoleCard(1, 'worker:lead-acme'),
      consoleCard(2, null),
      { id: 'n1', kind: 'note', text: 'hi' }
    ])
    const dispatcher = new RpcDispatcher({ runtime, methods: BOARD_CONSOLE_METHODS })
    const response = await dispatcher.dispatch(
      makeRequest('board.listConsoles', { worktree: `id:${WT}` })
    )
    expect(response).toMatchObject({
      ok: true,
      result: [
        { id: 'c1', tabId: 'tab-1', title: 'Console 1', role: 'worker:lead-acme' },
        { id: 'c2', tabId: 'tab-2', title: 'Console 2', role: null }
      ]
    })
  })

  async function list(
    cards: unknown[],
    terminals: TestTerminal[],
    activeLeafByTab: Record<string, string> = {}
  ) {
    const { runtime } = makeRuntime(cards, true, terminals, activeLeafByTab)
    const dispatcher = new RpcDispatcher({ runtime, methods: BOARD_CONSOLE_METHODS })
    const response = await dispatcher.dispatch(
      makeRequest('board.listConsoles', { worktree: `id:${WT}` })
    )
    return { response, runtime }
  }

  it('adds the live handle, running flag, agent and worktree to each row', async () => {
    const { response, runtime } = await list(
      [{ ...consoleCard(1, null), agentKind: 'codex' }, consoleCard(2, null)],
      [{ handle: 'term_a', tabId: 'tab-1', ptyId: 'pty-1', connected: true }]
    )
    expect(response).toMatchObject({
      ok: true,
      result: [
        {
          id: 'c1',
          tabId: 'tab-1',
          agent: 'codex',
          handle: 'term_a',
          running: true,
          worktreeId: WT,
          worktreePath: '/repo/wt-1'
        },
        { id: 'c2', tabId: 'tab-2', agent: null, handle: null, running: false }
      ]
    })
    expect(runtime.listTerminals).toHaveBeenCalledWith(`id:${WT}`, expect.any(Number))
  })

  it('reports a card whose terminal has exited as not running', async () => {
    const { response } = await list(
      [consoleCard(1, null)],
      [{ handle: 'term_dead', tabId: 'tab-1', ptyId: null, connected: false }]
    )
    expect(response).toMatchObject({
      ok: true,
      result: [{ id: 'c1', handle: 'term_dead', running: false }]
    })
  })

  it('prefers the live pane when a console tab is split', async () => {
    const { response } = await list(
      [consoleCard(1, null)],
      [
        { handle: 'term_dead', tabId: 'tab-1', ptyId: null, connected: false },
        { handle: 'term_live', tabId: 'tab-1', ptyId: 'pty-2', connected: true }
      ]
    )
    expect(response).toMatchObject({
      ok: true,
      result: [{ id: 'c1', handle: 'term_live', running: true }]
    })
  })

  const twoLivePanes: TestTerminal[] = [
    { handle: 'term_left', tabId: 'tab-1', leafId: 'leaf-l', ptyId: 'pty-1', connected: true },
    { handle: 'term_right', tabId: 'tab-1', leafId: 'leaf-r', ptyId: 'pty-2', connected: true }
  ]

  it('picks the focused pane when a console tab has two live panes', async () => {
    const { response } = await list([consoleCard(1, null)], twoLivePanes, { 'tab-1': 'leaf-r' })
    expect(response).toMatchObject({
      ok: true,
      result: [{ id: 'c1', handle: 'term_right', running: true, paneUnclear: false }]
    })
  })

  it('gives no handle when two panes are live and the focused one is unknown', async () => {
    const { response } = await list([consoleCard(1, null)], twoLivePanes)
    expect(response).toMatchObject({
      ok: true,
      result: [{ id: 'c1', handle: null, running: true, paneUnclear: true }]
    })
    const stale = await list([consoleCard(1, null)], twoLivePanes, { 'tab-1': 'leaf-gone' })
    expect(stale.response).toMatchObject({ result: [{ handle: null, paneUnclear: true }] })
  })

  it('finds a running console listed from its PTY record (renderer graph unavailable)', async () => {
    const { response } = await list(
      [consoleCard(1, null), consoleCard(2, null)],
      [
        {
          handle: 'term_pty',
          tabId: 'pty:pty-7',
          leafId: 'pty:pty-7',
          originTabId: 'tab-1',
          ptyId: 'pty-7',
          connected: true
        },
        {
          handle: 'term_other',
          tabId: 'pty:pty-8',
          originTabId: null,
          ptyId: 'pty-8',
          connected: true
        }
      ]
    )
    expect(response).toMatchObject({
      ok: true,
      result: [
        { id: 'c1', handle: 'term_pty', running: true },
        { id: 'c2', handle: null, running: false }
      ]
    })
  })

  it('reads the handle again on every call (a restarted console gets a new one)', async () => {
    const terminals: TestTerminal[] = [
      { handle: 'term_old', tabId: 'tab-1', ptyId: 'pty-1', connected: true }
    ]
    const { runtime } = makeRuntime([consoleCard(1, null)], true, terminals)
    const dispatcher = new RpcDispatcher({ runtime, methods: BOARD_CONSOLE_METHODS })
    const call = () =>
      dispatcher.dispatch(makeRequest('board.listConsoles', { worktree: `id:${WT}` }))
    expect(await call()).toMatchObject({ result: [{ handle: 'term_old' }] })
    terminals[0] = { handle: 'term_new', tabId: 'tab-1', ptyId: 'pty-9', connected: true }
    expect(await call()).toMatchObject({ result: [{ handle: 'term_new' }] })
  })
})

describe('board.resolveConsole', () => {
  const live = (n: number): TestTerminal => ({
    handle: `term_${n}`,
    tabId: `tab-${n}`,
    ptyId: `pty-${n}`,
    connected: true
  })

  async function resolve(cards: unknown[], terminals: TestTerminal[], card: unknown) {
    const { runtime } = makeRuntime(cards, true, terminals)
    const dispatcher = new RpcDispatcher({ runtime, methods: BOARD_CONSOLE_METHODS })
    return dispatcher.dispatch(makeRequest('board.resolveConsole', { worktree: `id:${WT}`, card }))
  }

  it('returns the running console with that exact title', async () => {
    const response = await resolve(
      [consoleCard(1, null), consoleCard(2, null)],
      [live(1), live(2)],
      'Console 2'
    )
    expect(response).toMatchObject({
      ok: true,
      result: { id: 'c2', tabId: 'tab-2', title: 'Console 2', handle: 'term_2', running: true }
    })
  })

  it('ignores letter case and outer spaces when no exact title matches', async () => {
    const response = await resolve([consoleCard(1, null)], [live(1)], '  console 1 ')
    expect(response).toMatchObject({ ok: true, result: { id: 'c1', handle: 'term_1' } })
  })

  it('prefers an exact title over a case-insensitive one', async () => {
    const cards = [
      { ...consoleCard(1, null), title: 'builder' },
      { ...consoleCard(2, null), title: 'Builder' }
    ]
    const response = await resolve(cards, [live(1), live(2)], 'Builder')
    expect(response).toMatchObject({ ok: true, result: { id: 'c2' } })
  })

  it('accepts a card id', async () => {
    const response = await resolve(
      [consoleCard(1, null), consoleCard(2, null)],
      [live(1), live(2)],
      'c1'
    )
    expect(response).toMatchObject({ ok: true, result: { id: 'c1', handle: 'term_1' } })
  })

  it('fails with board_card_pane_unclear instead of picking one of two live panes', async () => {
    const response = await resolve(
      [consoleCard(1, null)],
      [
        { handle: 'term_left', tabId: 'tab-1', leafId: 'leaf-l', ptyId: 'pty-1', connected: true },
        { handle: 'term_right', tabId: 'tab-1', leafId: 'leaf-r', ptyId: 'pty-2', connected: true }
      ],
      'Console 1'
    )
    expect(response).toMatchObject({ ok: false, error: { code: 'board_card_pane_unclear' } })
  })

  it('fails with board_card_not_found for an unknown card and names the known ones', async () => {
    const response = await resolve([consoleCard(1, null)], [live(1)], 'Nope')
    expect(response).toMatchObject({ ok: false, error: { code: 'board_card_not_found' } })
    expect(JSON.stringify(response)).toContain('board_card_not_found')
    expect(JSON.stringify(response)).toContain('Console 1')
  })

  it('fails with board_card_ambiguous when two cards share the title', async () => {
    const cards = [
      { ...consoleCard(1, null), title: 'Builder' },
      { ...consoleCard(2, null), title: 'Builder' }
    ]
    const response = await resolve(cards, [live(1), live(2)], 'Builder')
    expect(response).toMatchObject({ ok: false, error: { code: 'board_card_ambiguous' } })
    expect(JSON.stringify(response)).toContain('c1, c2')
  })

  it('fails with board_card_not_running when the card has no live terminal', async () => {
    const missing = await resolve([consoleCard(1, null)], [], 'Console 1')
    expect(JSON.stringify(missing)).toContain('board_card_not_running')
    const exited = await resolve(
      [consoleCard(1, null)],
      [{ handle: 'term_dead', tabId: 'tab-1', ptyId: null, connected: false }],
      'Console 1'
    )
    expect(missing).toMatchObject({ ok: false, error: { code: 'board_card_not_running' } })
    expect(exited).toMatchObject({ ok: false, error: { code: 'board_card_not_running' } })
  })

  it('rejects a missing or blank card name', async () => {
    expect((await resolve([consoleCard(1, null)], [live(1)], '   ')).ok).toBe(false)
    expect((await resolve([consoleCard(1, null)], [live(1)], undefined)).ok).toBe(false)
  })
})

describe('terminal.resolveTab', () => {
  async function resolveTab(terminals: TestTerminal[], tabId: unknown, activeLeafByTab = {}) {
    const { runtime } = makeRuntime([], true, terminals, activeLeafByTab)
    const dispatcher = new RpcDispatcher({ runtime, methods: BOARD_CONSOLE_METHODS })
    const response = await dispatcher.dispatch(makeRequest('terminal.resolveTab', { tabId }))
    return { response, runtime }
  }

  it('returns the running terminal of that tab, looked up across every worktree', async () => {
    const { response, runtime } = await resolveTab(
      [
        { handle: 'term_other', tabId: 'tab-2', ptyId: 'pty-2', connected: true },
        { handle: 'term_1', tabId: 'tab-1', ptyId: 'pty-1', connected: true }
      ],
      'tab-1'
    )
    expect(response).toMatchObject({ ok: true, result: { handle: 'term_1', tabId: 'tab-1' } })
    expect(runtime.listTerminals).toHaveBeenCalledWith(undefined, expect.any(Number))
  })

  it('keeps the tab link while terminals are listed from PTY records', async () => {
    const { response } = await resolveTab(
      [
        {
          handle: 'term_pty',
          tabId: 'pty:pty-1',
          originTabId: 'tab-1',
          ptyId: 'pty-1',
          connected: true
        }
      ],
      'tab-1'
    )
    expect(response).toMatchObject({ ok: true, result: { handle: 'term_pty' } })
  })

  it('picks the focused pane of a split tab', async () => {
    const { response } = await resolveTab(
      [
        { handle: 'term_left', tabId: 'tab-1', leafId: 'leaf-l', ptyId: 'pty-1', connected: true },
        { handle: 'term_right', tabId: 'tab-1', leafId: 'leaf-r', ptyId: 'pty-2', connected: true }
      ],
      'tab-1',
      { 'tab-1': 'leaf-r' }
    )
    expect(response).toMatchObject({ ok: true, result: { handle: 'term_right' } })
  })

  it('fails with terminal_tab_not_found for an unknown or closed tab, never another terminal', async () => {
    const { response } = await resolveTab(
      [{ handle: 'term_1', tabId: 'tab-1', ptyId: 'pty-1', connected: true }],
      'tab-gone'
    )
    expect(response).toMatchObject({ ok: false, error: { code: 'terminal_tab_not_found' } })
    expect(JSON.stringify(response)).not.toContain('term_1')
  })

  it('fails with terminal_tab_not_running when the tab has only an exited terminal', async () => {
    const { response } = await resolveTab(
      [{ handle: 'term_dead', tabId: 'tab-1', ptyId: null, connected: false }],
      'tab-1'
    )
    expect(response).toMatchObject({ ok: false, error: { code: 'terminal_tab_not_running' } })
  })

  it('fails with terminal_tab_pane_unclear for two live panes and no known focus', async () => {
    const { response } = await resolveTab(
      [
        { handle: 'term_left', tabId: 'tab-1', leafId: 'leaf-l', ptyId: 'pty-1', connected: true },
        { handle: 'term_right', tabId: 'tab-1', leafId: 'leaf-r', ptyId: 'pty-2', connected: true }
      ],
      'tab-1'
    )
    expect(response).toMatchObject({ ok: false, error: { code: 'terminal_tab_pane_unclear' } })
  })

  it('rejects a blank tab id', async () => {
    expect((await resolveTab([], '  ')).response.ok).toBe(false)
  })
})

describe('card address across a console restart (9.7)', () => {
  it('card:<id> follows the card to its new terminal; the old tab is never used', async () => {
    // Before restart: card c1 owns tab-1.
    const before = makeRuntime([consoleCard(1, null)], true, [
      { handle: 'term_old', tabId: 'tab-1', ptyId: 'pty-1', connected: true }
    ])
    const d1 = new RpcDispatcher({ runtime: before.runtime, methods: BOARD_CONSOLE_METHODS })
    expect(
      await d1.dispatch(makeRequest('board.resolveConsole', { worktree: `id:${WT}`, card: 'c1' }))
    ).toMatchObject({ ok: true, result: { handle: 'term_old' } })

    // After restart: same card id, new tab; the old tab's terminal may still be closing.
    const after = makeRuntime([{ ...consoleCard(1, null), tabId: 'tab-new' }], true, [
      { handle: 'term_old', tabId: 'tab-1', ptyId: 'pty-1', connected: true },
      { handle: 'term_new', tabId: 'tab-new', ptyId: 'pty-9', connected: true }
    ])
    const d2 = new RpcDispatcher({ runtime: after.runtime, methods: BOARD_CONSOLE_METHODS })
    expect(
      await d2.dispatch(makeRequest('board.resolveConsole', { worktree: `id:${WT}`, card: 'c1' }))
    ).toMatchObject({ ok: true, result: { id: 'c1', tabId: 'tab-new', handle: 'term_new' } })
  })

  it('reads "not running" while the new terminal is still starting, not the old one', async () => {
    const { runtime } = makeRuntime([{ ...consoleCard(1, null), tabId: 'tab-new' }], true, [
      { handle: 'term_old', tabId: 'tab-1', ptyId: 'pty-1', connected: true }
    ])
    const dispatcher = new RpcDispatcher({ runtime, methods: BOARD_CONSOLE_METHODS })
    const response = await dispatcher.dispatch(
      makeRequest('board.resolveConsole', { worktree: `id:${WT}`, card: 'c1' })
    )
    expect(response).toMatchObject({ ok: false, error: { code: 'board_card_not_running' } })
    expect(JSON.stringify(response)).not.toContain('term_old')
  })
})

describe('board.spawnConsole --workdir', () => {
  function workdirRuntime(paths: Record<string, string>) {
    const emitClientEvent = vi.fn((_event: RuntimeBoardSpawnConsoleEvent) => ({ delivered: true }))
    const runtime = {
      showManagedWorktree: vi.fn(async (selector: string) => {
        const id = selector.replace(/^id:/, '')
        return { id, path: paths[id], repoId: id === 'other' ? 'repo-2' : 'repo-1' }
      }),
      getUIState: () => ({ boardsByWorktree: {} }),
      notifyBoardSpawnConsole: emitClientEvent
    }
    return { runtime: runtime as unknown as DobiusRuntimeService, emitClientEvent }
  }

  it('keeps the card on the workspace Board and sends the work folder', async () => {
    const { runtime, emitClientEvent } = workdirRuntime({ bugs: '/r/BUGS', lead: '/r/LEAD' })
    const result = await spawnBoardConsole(runtime, {
      ...baseSpawn,
      worktree: 'id:bugs',
      workdir: 'id:lead'
    })
    expect(result.worktreeId).toBe('bugs')
    expect(emitClientEvent.mock.calls[0][0]).toMatchObject({
      worktreeId: 'bugs',
      workdirPath: '/r/LEAD'
    })
  })

  it('sends no work folder when it is the Board worktree itself', async () => {
    const { runtime, emitClientEvent } = workdirRuntime({ bugs: '/r/BUGS' })
    await spawnBoardConsole(runtime, { ...baseSpawn, worktree: 'id:bugs', workdir: 'id:bugs' })
    expect(emitClientEvent.mock.calls[0][0].workdirPath).toBeUndefined()
  })

  it('refuses a bug auto-fix worktree as the work folder', async () => {
    const { runtime, emitClientEvent } = workdirRuntime({
      bugs: '/r/BUGS',
      fix: '/r/autofix-crash-1'
    })
    await expect(
      spawnBoardConsole(runtime, { ...baseSpawn, worktree: 'id:bugs', workdir: 'id:fix' })
    ).rejects.toThrow(/workdir_refused/)
    expect(emitClientEvent).not.toHaveBeenCalled()
  })

  it('refuses a work folder from another repo, and an auto-fix Board', async () => {
    const { runtime, emitClientEvent } = workdirRuntime({
      bugs: '/r/BUGS',
      other: '/x/OTHER',
      fix: '/r/autofix-crash-1',
      lead: '/r/LEAD'
    })
    const input = (worktree: string, workdir: string) =>
      ({ ...baseSpawn, worktree, workdir }) as SpawnBoardConsoleInput
    await expect(spawnBoardConsole(runtime, input('id:bugs', 'id:other'))).rejects.toThrow(
      /same repo/
    )
    await expect(spawnBoardConsole(runtime, input('id:fix', 'id:lead'))).rejects.toThrow(
      /workdir_refused/
    )
    expect(emitClientEvent).not.toHaveBeenCalled()
  })
})
