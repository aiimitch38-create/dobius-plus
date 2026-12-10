// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../../../../shared/automations-types'
import { newLoopState } from '../../../../../shared/automation-loops'

const { boards, api } = vi.hoisted(() => ({
  boards: Object.fromEntries(
    ['A', 'B'].map((id) => [
      id,
      {
        cards: [{ id: `card-${id}`, kind: 'console', tabId: `tab-${id}`, title: id }],
        groups: []
      }
    ])
  ),
  api: { list: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() }
}))
vi.mock('@/store', () => ({ useAppStore: (select: (state: object) => unknown) => select({}) }))
vi.mock('@/store/slices/board', () => ({ getBoard: (_: unknown, id: string) => boards[id] }))
vi.mock('@/i18n/i18n', () => ({ translate: (_: string, fallback: string) => fallback }))
vi.mock('@/lib/utils', () => ({ cn: (...names: unknown[]) => names.filter(Boolean).join(' ') }))
vi.mock('../board-route/board-room-project', () => ({
  boardProjectIdOf: (id: string) => `repo-${id}`
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('lucide-react', () => {
  const Icon = () => null
  return {
    Pause: Icon,
    Play: Icon,
    Plus: Icon,
    Trash2: Icon,
    Bot: Icon,
    Layers: Icon,
    ListChecks: Icon,
    Users: Icon
  }
})
vi.mock('@/components/ui/button', () => ({
  Button: ({
    variant: _v,
    size: _s,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string; size?: string }) => (
    <button {...props} />
  )
}))
vi.mock('@/components/ui/input', () => ({
  Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => <input {...props} />
}))
vi.mock('@/components/ui/label', () => ({
  Label: (props: React.LabelHTMLAttributes<HTMLLabelElement>) => <label {...props} />
}))
vi.mock('@/components/ui/checkbox', () => ({
  Checkbox: ({
    checked,
    onCheckedChange
  }: {
    checked: boolean
    onCheckedChange: (on: boolean) => void
  }) => (
    <input
      type="checkbox"
      checked={checked}
      onChange={(event) => onCheckedChange(event.target.checked)}
    />
  )
}))
vi.mock('@/components/ui/select', () => {
  const Wrapper = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>
  return {
    Select: Wrapper,
    SelectContent: Wrapper,
    SelectItem: Wrapper,
    SelectTrigger: Wrapper,
    SelectValue: Wrapper
  }
})
vi.mock('./BoardLoopFormWhen', () => ({ BoardLoopFormWhen: () => null }))
vi.mock('./BoardLoopFormStop', () => ({ BoardLoopFormStop: () => null }))
vi.mock('./BoardLoopTemplatesGrid', () => ({
  BoardLoopTemplatesGrid: () => null,
  BoardLoopTemplatePills: () => null
}))

import { BoardLoopsPanel } from './BoardLoopsPanel'

describe('actual Loops panel and form draft lifetime', () => {
  let host: HTMLDivElement
  let root: Root
  let pending: ((rows: Automation[]) => void)[]
  let poll: () => void
  const render = async (id = 'A'): Promise<void> => {
    await act(async () => root.render(<BoardLoopsPanel worktreeId={id} />))
  }
  const click = async (text: string): Promise<void> => {
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text))
    expect(button, `button ${text}`).toBeDefined()
    await act(async () => button!.click())
  }
  const edit = async (id: string, value: string): Promise<void> => {
    const input = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!
    const prototype =
      input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    await act(async () => {
      Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(input.value).toBe(value)
  }
  const answer = async (index: number, id: string, name: string): Promise<void> => {
    await act(async () =>
      pending[index]([
        {
          id: name,
          name,
          enabled: false,
          loop: {
            worktreeId: id,
            state: newLoopState(),
            trigger: { kind: 'schedule', target: { type: 'board' }, everyMs: 60000 }
          }
        } as Automation
      ])
    )
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    pending = []
    api.list.mockImplementation(() => new Promise<Automation[]>((resolve) => pending.push(resolve)))
    Object.assign(window, { api: { automations: api } })
    vi.spyOn(window, 'setInterval').mockImplementation((callback) => {
      poll = callback as () => void
      return 1
    })
    vi.spyOn(window, 'clearInterval')
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    vi.restoreAllMocks()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it('keeps edited real form fields and DOM nodes across equal, changed and stale replies', async () => {
    await render()
    await answer(0, 'A', 'original')
    await click('New loop')
    await edit('board-loop-name', 'Unsaved name')
    await edit('board-loop-instruction', 'Do not lose this instruction')
    const textarea = host.querySelector('#board-loop-instruction')
    for (let i = 0; i < 20; i += 1) {
      await act(async () => poll())
      await answer(pending.length - 1, 'A', i < 10 ? 'original' : 'changed')
    }
    await act(async () => {
      poll()
      poll()
    })
    await answer(pending.length - 1, 'A', 'latest')
    await answer(pending.length - 2, 'A', 'obsolete')
    expect(host.querySelector('#board-loop-instruction')).toBe(textarea)
    expect((textarea as HTMLTextAreaElement).value).toBe('Do not lose this instruction')
    expect(host.querySelector<HTMLInputElement>('#board-loop-name')?.value).toBe('Unsaved name')
    await click('Cancel')
    expect(host.textContent).toContain('latest')
    expect(host.textContent).not.toContain('obsolete')
    expect(api.create).not.toHaveBeenCalled()
    expect(api.update).not.toHaveBeenCalled()
  })

  it('keeps workspace drafts separate and restores each when switching back', async () => {
    await render('A')
    await click('Start from scratch')
    await edit('board-loop-instruction', 'A-only draft')
    await render('B')
    expect(host.querySelector('#board-loop-instruction')).toBeNull()
    await click('Start from scratch')
    await edit('board-loop-instruction', 'B-only draft')
    await answer(0, 'A', 'late-A')
    await render('A')
    expect(host.querySelector<HTMLTextAreaElement>('#board-loop-instruction')?.value).toBe(
      'A-only draft'
    )
    await render('B')
    expect(host.querySelector<HTMLTextAreaElement>('#board-loop-instruction')?.value).toBe(
      'B-only draft'
    )
    expect(api.create).not.toHaveBeenCalled()
    expect(api.update).not.toHaveBeenCalled()
  })

  it('keeps both recipient edits and the owning workspace when a save finishes after navigation', async () => {
    let finishCreate!: (value: { id: string }) => void
    api.create.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishCreate = resolve
        })
    )
    api.update.mockResolvedValue({})
    await render('A')
    await click('Start from scratch')
    await edit('board-loop-instruction', 'A instruction')
    await click('Pick consoles')
    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click())
    await click('Create loop')
    expect(api.create).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: 'A', projectId: 'repo-A' })
    )
    await render('B')
    await click('Start from scratch')
    await edit('board-loop-instruction', 'B unsaved instruction')
    await act(async () => finishCreate({ id: 'created-A' }))
    expect(api.update).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'created-A',
        updates: expect.objectContaining({
          loop: expect.objectContaining({
            worktreeId: 'A',
            trigger: expect.objectContaining({ target: { type: 'tab', tabId: 'tab-A' } })
          })
        })
      })
    )
    expect(host.querySelector<HTMLTextAreaElement>('#board-loop-instruction')?.value).toBe(
      'B unsaved instruction'
    )
    await render('A')
    expect(host.querySelector('#board-loop-instruction')).toBeNull()
  })
})
