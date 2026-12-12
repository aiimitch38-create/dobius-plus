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
vi.mock('@/store', () => ({
  useAppStore: (select: (state: object) => unknown) =>
    select({
      boardsByWorktree: boards,
      repos: ['A', 'B'].map((id) => ({ id, path: `/${id}`, displayName: id, addedAt: 1 })),
      projectHostSetups: ['A', 'B'].map((id) => ({
        repoId: id,
        projectId: `project-${id}`,
        hostId: 'local'
      }))
    })
}))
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
  const Wrapper = ({ children }: { children?: React.ReactNode }) => <>{children}</>
  return {
    Select: ({
      children,
      value,
      onValueChange
    }: {
      children?: React.ReactNode
      value: string
      onValueChange: (value: string) => void
    }) => {
      const trigger = React.Children.toArray(children).find(
        (child) =>
          React.isValidElement(child) && (child.props as Record<string, unknown>)['aria-label']
      )
      const label = React.isValidElement(trigger)
        ? ((trigger.props as Record<string, unknown>)['aria-label'] as string)
        : undefined
      return (
        <select
          aria-label={label}
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
        >
          {children}
        </select>
      )
    },
    SelectContent: Wrapper,
    SelectItem: ({
      children,
      value,
      disabled
    }: {
      children?: React.ReactNode
      value: string
      disabled?: boolean
    }) => (
      <option value={value} disabled={disabled}>
        {children}
      </option>
    ),
    SelectTrigger: () => null,
    SelectValue: () => null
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
  const select = async (label: string, value: string): Promise<void> => {
    const element = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!
    await act(async () => {
      element.value = value
      element.dispatchEvent(new Event('change', { bubbles: true }))
    })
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

  it('saves explicit global scope without binding it to the open project', async () => {
    api.create.mockResolvedValue({ id: 'global' })
    api.update.mockResolvedValue({})
    await render('A')
    await click('Start from scratch')
    await edit('board-loop-instruction', 'Global instruction')
    await select('Execution scope', 'all')
    expect(host.querySelector<HTMLTextAreaElement>('#board-loop-instruction')?.value).toBe(
      'Global instruction'
    )
    await click('Create loop')
    expect(api.create).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: '',
        workspaceId: null,
        runContext: null,
        enabled: false
      })
    )
    const saved = api.update.mock.calls[0][0].updates.loop
    expect(saved).toMatchObject({ worktreeId: '', scope: { type: 'all-consoles' } })
    expect(saved.contextWorktreeId).toBeUndefined()
    await render('B')
    await act(async () =>
      pending.at(-1)!([
        { id: 'global', name: 'Global saved', enabled: true, loop: saved } as Automation
      ])
    )
    expect(host.textContent).toContain('Global saved')
    expect(host.textContent).toContain('All Dobius consoles')
    await act(async () => root.unmount())
    root = createRoot(host)
    await render('B')
    await act(async () =>
      pending.at(-1)!([
        {
          id: 'global',
          name: 'Reloaded global',
          enabled: true,
          loop: JSON.parse(JSON.stringify(saved))
        } as Automation
      ])
    )
    expect(host.textContent).toContain('Reloaded global')
    expect(host.textContent).toContain('All Dobius consoles')
  })

  it('persists selected project/host through navigation and keeps list filters read-only', async () => {
    api.create.mockResolvedValue({ id: 'project-loop' })
    api.update.mockResolvedValue({})
    await render('A')
    await click('Start from scratch')
    await edit('board-loop-instruction', 'Project A instruction')
    const projectKey = JSON.stringify(['project-A', 'local'])
    await select('Execution scope', projectKey)
    await render('B')
    await render('A')
    expect(
      host.querySelector<HTMLSelectElement>('select[aria-label="Execution scope"]')?.value
    ).toBe(projectKey)
    await click('Create loop')
    const saved = api.update.mock.calls[0][0].updates.loop
    expect(saved).toMatchObject({
      worktreeId: '',
      scope: { type: 'project', projectId: 'project-A', hostId: 'local' }
    })
    await render('B')
    await act(async () =>
      pending.at(-1)!([
        { id: 'project-loop', name: 'Project A saved', enabled: false, loop: saved } as Automation
      ])
    )
    expect(host.textContent).not.toContain('Project A saved')
    const writes = api.update.mock.calls.length
    await select('Show loops', 'all')
    expect(host.textContent).toContain('Project A saved')
    await select('Show loops', JSON.stringify(['project-B', 'local']))
    expect(host.textContent).not.toContain('Project A saved')
    expect(api.update).toHaveBeenCalledTimes(writes)
  })

  it('shows loading, error and retry without altering saved loops', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
    api.list.mockRejectedValueOnce(new Error('offline'))
    await render('A')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not load loops')
    await click('Retry')
    await act(async () => pending.at(-1)!([]))
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.textContent).toContain('Start from scratch')
    expect(api.update).not.toHaveBeenCalled()
    errorLog.mockRestore()
  })
})
