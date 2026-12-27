// @vitest-environment happy-dom
import { act, Suspense } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BoardStudioId } from '../board-studios/board-studio-ids'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const { stub } = vi.hoisted(() => ({
  stub: (name: string) => () => <div data-home-stub={name}>{`stub:${name}`}</div>
}))

// Why: the test proves Home mounts the studio host from the store slot and
// closes back to Home; the Home widgets and the hosted pages are not under test.
vi.mock('./HomeTopPills', () => ({ HomeTopPills: stub('HomeTopPills'), homeStatusText: () => '' }))
vi.mock('./HomeLauncherBar', () => ({ HomeLauncherBar: stub('HomeLauncherBar') }))
vi.mock('./HomeRepoList', () => ({ HomeRepoList: stub('HomeRepoList') }))
const character = vi.hoisted(() => ({ render: vi.fn() }))
vi.mock('@/components/dictation/VoiceOrb', () => ({
  VoiceOrb: (props: { size: number; getLevel: () => number }) => {
    character.render(props)
    return <div data-home-stub="VoiceOrb" />
  }
}))
vi.mock('@/components/dictation/voice-orb-live-level', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/dictation/voice-orb-live-level')>()),
  voiceOrbLevelSource: { current: () => 0 }
}))
vi.mock('@/components/confirmation-dialog', () => ({
  useConfirmationDialog: () => async () => false
}))
vi.mock('@/components/sidebar/WorktreeOpenInMenu', () => ({ openWorktreePath: vi.fn() }))
vi.mock('../board-presets/board-preset-store', () => ({
  listBoardPresets: async () => []
}))
vi.mock('../board-presets/preset-catalog', () => ({ presetCatalog: () => [] }))
vi.mock('../board-studios/BoardStudioHost', () => ({
  BoardStudioHost: ({
    studio,
    worktreeId,
    onClose
  }: {
    studio: BoardStudioId | null
    worktreeId: string | null
    onClose: () => void
  }) =>
    studio ? (
      <div data-studio-host={studio} data-worktree={String(worktreeId)}>
        {`host:${studio}`}
        <button type="button" onClick={onClose}>
          close-studio
        </button>
      </div>
    ) : null
}))

const storeMock = vi.hoisted(() => ({ store: null as null | import('zustand').StoreApi<any> }))
vi.mock('@/store', async () => {
  const { create } = await import('zustand')
  const useAppStore = create<Record<string, unknown>>((set) => ({
    activeView: 'home',
    activeWorktreeId: null,
    activeRepoId: null,
    repos: [],
    worktreesByRepo: {},
    boardsByWorktree: {},
    tabsByWorktree: {},
    agentStatusByPaneKey: {},
    acknowledgedAgentsByPaneKey: {},
    agentStatusEpoch: 0,
    settings: null,
    activeModal: 'none',
    boardStudio: null,
    adamAwake: false,
    setAdamAwake: (awake: boolean) => set({ adamAwake: awake }),
    requestAdamDock: vi.fn(),
    adamWakeOrigin: null,
    setAdamWakeOrigin: (origin: unknown) => set({ adamWakeOrigin: origin }),
    setBoardStudio: (studio: BoardStudioId | null) => set({ boardStudio: studio }),
    openModal: vi.fn(),
    addRepo: async () => null,
    removeProject: async () => undefined
  }))
  storeMock.store = useAppStore
  return { useAppStore }
})

vi.stubEnv('VITE_DOBIUS_APP_VERSION', '0.0.0-test')

import BoardHome from './BoardHome'

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  storeMock.store!.setState({ boardStudio: null })
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function renderHome(): void {
  act(() =>
    root.render(
      <Suspense fallback={null}>
        <BoardHome />
      </Suspense>
    )
  )
}

describe('BoardHome studio host', () => {
  it('keeps the greeting character on the shared voice meter', () => {
    renderHome()
    const props = character.render.mock.lastCall![0]
    expect(props.size).toBe(112)
    expect(props.getLevel()).toBe(0)
    expect(container.querySelectorAll('[data-home-stub="VoiceOrb"]')).toHaveLength(1)
  })

  it('renders Home with no studio host until one is opened', () => {
    renderHome()
    expect(container.textContent).toContain('stub:HomeLauncherBar')
    expect(container.querySelector('[data-studio-host]')).toBeNull()
  })

  it.each(['automations', 'settings'] as BoardStudioId[])(
    'hosts the %s studio over Home with no workspace',
    (studio) => {
      renderHome()
      act(() => storeMock.store!.getState().setBoardStudio(studio))
      const host = container.querySelector('[data-studio-host]')
      expect(host?.getAttribute('data-studio-host')).toBe(studio)
      expect(host?.getAttribute('data-worktree')).toBe('null')
      // Home stays mounted underneath.
      expect(container.textContent).toContain('stub:HomeLauncherBar')
    }
  )

  it('closing the studio returns to Home', () => {
    renderHome()
    act(() => storeMock.store!.getState().setBoardStudio('settings'))
    const close = container.querySelector('[data-studio-host] button')
    expect(close?.textContent).toBe('close-studio')
    act(() => close!.click())
    expect(storeMock.store!.getState().boardStudio).toBeNull()
    expect(container.querySelector('[data-studio-host]')).toBeNull()
    expect(container.textContent).toContain('stub:HomeLauncherBar')
  })

  it('clicking the sleeping orb wakes Adam and starts a voice turn', () => {
    const pressPtt = vi.fn(async () => undefined)
    ;(window as unknown as { api: unknown }).api = { jarvis: { pressPtt } }
    storeMock.store!.setState({ adamAwake: false })
    renderHome()
    const orb = container.querySelector('button[aria-label]') as HTMLButtonElement
    act(() => orb.click())
    expect(storeMock.store!.getState().adamAwake).toBe(true)
    expect(pressPtt).toHaveBeenCalledTimes(1)
    expect(storeMock.store!.getState().adamWakeOrigin).not.toBeNull()
  })

  it('does not press push-to-talk again while a voice turn is already showing', async () => {
    const { publishVoiceOrbPresentation } = await import('@/components/dictation/voice-orb-live-level')
    const pressPtt = vi.fn(async () => undefined)
    ;(window as unknown as { api: unknown }).api = { jarvis: { pressPtt } }
    storeMock.store!.setState({ adamAwake: false })
    publishVoiceOrbPresentation({ state: 'listening', activitySource: 'input' })
    try {
      renderHome()
      const orb = container.querySelector('button[aria-label]') as HTMLButtonElement
      act(() => orb.click())
      expect(storeMock.store!.getState().adamAwake).toBe(true)
      expect(pressPtt).not.toHaveBeenCalled()
    } finally {
      publishVoiceOrbPresentation({ state: 'idle', activitySource: 'preview' })
    }
  })

  it('keeps a rejected push-to-talk from escaping as an unhandled rejection', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const pressPtt = vi.fn(async () => {
      throw new Error('ipc gone')
    })
    ;(window as unknown as { api: unknown }).api = { jarvis: { pressPtt } }
    storeMock.store!.setState({ adamAwake: false })
    renderHome()
    const orb = container.querySelector('button[aria-label]') as HTMLButtonElement
    act(() => orb.click())
    await Promise.resolve()
    await Promise.resolve()
    expect(error).toHaveBeenCalledWith('pressPtt failed', expect.any(Error))
    error.mockRestore()
  })

  it('clears the open studio when Home unmounts', () => {
    renderHome()
    act(() => storeMock.store!.getState().setBoardStudio('automations'))
    act(() => root.unmount())
    expect(storeMock.store!.getState().boardStudio).toBeNull()
    // afterEach unmounts again; a second unmount of a fresh root is a no-op.
    root = createRoot(container)
  })
})
