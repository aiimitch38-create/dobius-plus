// @vitest-environment happy-dom
import React, { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../../../../shared/automations-types'
import { AUTOMATIONS_CHANGED_EVENT, useBoardLoops } from './board-loop-list'

type Read = { resolve: (value: Automation[]) => void; reject: (error: Error) => void }
const row = (id: string, worktreeId = 'A'): Automation =>
  ({ id, name: id, loop: { worktreeId } }) as Automation

describe('Loops list request lifetime', () => {
  let root: Root
  let host: HTMLDivElement
  let reads: Read[]
  let poll: () => void
  let refresh: () => void
  let mounted: number
  let unmounted: number

  function Probe({ workspace }: { workspace: string | null }): React.JSX.Element {
    const result = useBoardLoops(workspace)
    refresh = result.refresh
    const [draft] = useState('unsaved instruction')
    React.useEffect(() => {
      mounted += 1
      return () => {
        unmounted += 1
      }
    }, [])
    return (
      <div>
        <input value={draft} readOnly />
        <output>{result.loops.map((loop) => loop.id).join(',')}</output>
      </div>
    )
  }

  const render = async (workspace: string | null = 'A'): Promise<void> => {
    await act(async () => root.render(<Probe workspace={workspace} />))
  }
  const answer = async (read: Read, rows: Automation[]): Promise<void> => {
    await act(async () => read.resolve(rows))
  }
  const ids = (): string => host.querySelector('output')?.textContent ?? ''

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    mounted = 0
    unmounted = 0
    reads = []
    Object.assign(window, {
      api: {
        automations: {
          list: vi.fn(
            () => new Promise<Automation[]>((resolve, reject) => reads.push({ resolve, reject }))
          )
        }
      }
    })
    vi.spyOn(window, 'setInterval').mockImplementation((callback) => {
      poll = callback as () => void
      return 1
    })
    vi.spyOn(window, 'clearInterval')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('keeps the newer same-workspace poll when an older response arrives last', async () => {
    await render()
    await answer(reads[0], [row('baseline')])
    await act(async () => {
      poll()
      poll()
    })
    await answer(reads[2], [row('new')])
    await answer(reads[1], [row('old')])
    expect(ids()).toBe('new')
  })

  it('makes progress when every reply arrives with a newer poll still pending', async () => {
    await render()
    for (let i = 0; i < 4; i += 1) {
      await act(async () => poll())
      await answer(reads[i], [row(`progress-${i}`)])
      expect(ids()).toBe(`progress-${i}`)
    }
  })

  it('ignores a read abandoned by StrictMode effect replay', async () => {
    await act(async () =>
      root.render(
        <React.StrictMode>
          <Probe workspace="A" />
        </React.StrictMode>
      )
    )
    expect(reads).toHaveLength(2)
    await answer(reads[0], [row('abandoned')])
    expect(ids()).toBe('')
    await answer(reads[1], [row('active')])
    expect(ids()).toBe('active')
  })

  it('ignores an old workspace response after switching away and back', async () => {
    await render('A')
    await render('B')
    await render('A')
    await answer(reads[2], [row('current-A')])
    await answer(reads[1], [row('late-B', 'B')])
    await answer(reads[0], [row('old-A')])
    expect(ids()).toBe('current-A')
  })

  it('does not expose the previous workspace rows while the next one is loading', async () => {
    await render('A')
    await answer(reads[0], [row('A-loop')])
    await render('B')
    expect(ids()).toBe('')
    await answer(reads[1], [row('B-loop', 'B')])
    expect(ids()).toBe('B-loop')
  })

  it('invalidates pending reads when workspace becomes null', async () => {
    await render()
    await render(null)
    await answer(reads[0], [row('late')])
    expect(ids()).toBe('')
    expect(reads).toHaveLength(1)
  })

  it('preserves draft and DOM identity across equal and changed polling results', async () => {
    await render()
    const input = host.querySelector('input')
    await answer(reads[0], [row('first')])
    for (let i = 0; i < 20; i += 1) {
      await act(async () => poll())
      await answer(reads.at(-1)!, [row(i < 10 ? 'first' : 'changed')])
    }
    expect(host.querySelector('input')).toBe(input)
    expect(input?.value).toBe('unsaved instruction')
    expect(mounted).toBe(1)
    expect(unmounted).toBe(0)
  })

  it('removes poll/change hooks and rejects old callbacks after unmount', async () => {
    await render()
    const oldRefresh = refresh
    await act(async () => root.unmount())
    await answer(reads[0], [row('late')])
    window.dispatchEvent(new Event(AUTOMATIONS_CHANGED_EVENT))
    oldRefresh()
    expect(reads).toHaveLength(1)
    expect(window.clearInterval).toHaveBeenCalledWith(1)
    root = createRoot(host)
  })

  it('keeps existing rows on a failed refresh and recovers on the next change event', async () => {
    await render()
    await answer(reads[0], [row('baseline')])
    await act(async () => poll())
    await act(async () => reads[1].reject(new Error('offline')))
    expect(ids()).toBe('baseline')
    await act(async () => window.dispatchEvent(new Event(AUTOMATIONS_CHANGED_EVENT)))
    await answer(reads[2], [row('recovered')])
    expect(ids()).toBe('recovered')
  })
})
