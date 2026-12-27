// @vitest-environment happy-dom
// Regression for Board card 240deec0: zooming the Board in and out fast wiped
// every console's terminal session. Each live <-> glance flip used to swap
// createPortal(pane, target) for a bare pane, which remounted the TerminalPane
// (detach/reattach, PTY at risk). This wires the real ConsoleCardBody to the
// real StablePortal the way Terminal.tsx does and zooms hard.
import { act, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const PANE_KEY = 'tab-1:leaf-1'
const storeState = {
  settings: { terminalFontSize: 14 },
  activeWorktreeId: 'other-wt'
}
vi.mock('@/store', () => {
  const useAppStore = (selector: (s: typeof storeState) => unknown) => selector(storeState)
  useAppStore.getState = () => storeState
  return { useAppStore }
})
vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('@/lib/activate-tab-and-focus-pane', () => ({ activateTabAndFocusPane: vi.fn() }))
vi.mock('./use-console-pane', () => ({
  useConsolePane: () => ({ tabExists: true, leafId: 'leaf-1', paneKey: PANE_KEY })
}))
vi.mock('./ConsoleGlance', () => ({
  ConsoleGlanceView: () => <div data-testid="glance" />
}))
type PortalTarget = { tabId: string; target: HTMLElement }
let portals: PortalTarget[] = []
let publishes = 0
vi.mock('@/components/activity/activity-terminal-portal', () => ({
  setActivityTerminalPortals: (targets: PortalTarget[]) => {
    portals = targets
    publishes += 1
  }
}))

const { ConsoleCardBody } = await import('./ConsoleCardBody')
const { resetBoardTerminalSlotsForTest } = await import('./board-terminal-slots')
const { CONSOLE_SETTLE_MS } = await import('./console-render-plan')
const { StablePortal } = await import('@/components/terminal-pane/StablePortal')

class NoopObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const card = {
  id: 'card-1',
  kind: 'console' as const,
  tabId: 'tab-1',
  title: 'Hermes 1',
  agentKind: 'hermes',
  x: 0,
  y: 0,
  w: 400,
  h: 300,
  z: 1
}

let mounts = 0
let unmounts = 0
/** Stands in for TerminalPane: its mount/unmount is the PTY attach/detach. */
function Pane(): React.JSX.Element {
  useEffect(() => {
    mounts += 1
    return () => {
      unmounts += 1
    }
  }, [])
  return <span data-testid="pane">terminal</span>
}

type PaneHost = (target: HTMLElement | null) => React.ReactNode
const stableHost: PaneHost = (target) => (
  <StablePortal target={target}>
    <Pane />
  </StablePortal>
)
/** The pre-fix Terminal.tsx shape: a portal when borrowed, a bare pane otherwise. */
const remountingHost: PaneHost = (target) =>
  target ? createPortal(<Pane key="p" />, target, 'p') : <Pane key="p" />

let boardContainer: HTMLDivElement
let workspaceContainer: HTMLDivElement
let boardRoot: Root
let workspaceRoot: Root

beforeEach(() => {
  vi.useFakeTimers()
  resetBoardTerminalSlotsForTest()
  portals = []
  publishes = 0
  mounts = 0
  unmounts = 0
  vi.stubGlobal('ResizeObserver', NoopObserver)
  vi.stubGlobal('IntersectionObserver', NoopObserver)
  boardContainer = document.createElement('div')
  workspaceContainer = document.createElement('div')
  document.body.append(boardContainer, workspaceContainer)
  boardRoot = createRoot(boardContainer)
  workspaceRoot = createRoot(workspaceContainer)
})

afterEach(() => {
  act(() => {
    boardRoot.unmount()
    workspaceRoot.unmount()
  })
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const pane = (): Element | null => document.querySelector('[data-testid="pane"]')
const inCard = (): boolean => boardContainer.querySelector('[data-testid="pane"]') !== null

/** One zoom frame: the card re-renders, then Terminal re-renders with the published portals. */
function zoomTo(zoom: number, host: PaneHost): void {
  act(() => {
    boardRoot.render(
      <ConsoleCardBody worktreeId="wt" card={card as never} zoom={zoom} focused={false} />
    )
  })
  act(() => {
    workspaceRoot.render(host(portals.find((p) => p.tabId === card.tabId)?.target ?? null))
  })
}

function settle(host: PaneHost): void {
  act(() => {
    vi.advanceTimersByTime(CONSOLE_SETTLE_MS + 1)
  })
  act(() => {
    workspaceRoot.render(host(portals.find((p) => p.tabId === card.tabId)?.target ?? null))
  })
}

const FAR_OUT = 0.2
const SETTLED_FLIPS = 12

function zoomHard(host: PaneHost): void {
  zoomTo(1, host)
  expect(inCard()).toBe(true)

  // A frantic pinch: 40 frames swinging across the glance threshold, 20ms apart.
  const before = publishes
  for (let frame = 0; frame < 40; frame += 1) {
    zoomTo(frame % 2 === 0 ? FAR_OUT : 1, host)
    act(() => {
      vi.advanceTimersByTime(20)
    })
  }
  // Mid-gesture the card only scales visually: the pane is never handed back.
  expect(publishes).toBe(before)
  expect(inCard()).toBe(true)

  // Quick zooms that each settle: every one really flips live <-> glance.
  for (let flip = 0; flip < SETTLED_FLIPS; flip += 1) {
    const out = flip % 2 === 0
    zoomTo(out ? FAR_OUT : 1, host)
    settle(host)
    expect(inCard()).toBe(!out)
    expect(pane()).not.toBeNull()
  }
}

describe('Board zoom never remounts a console terminal (card 240deec0)', () => {
  it('keeps one mounted pane through a frantic pinch and repeated live/glance flips', () => {
    zoomTo(1, stableHost)
    const first = pane()
    expect(first).not.toBeNull()

    zoomHard(stableHost)

    expect(mounts).toBe(1)
    expect(unmounts).toBe(0)
    // The very same DOM node, so the xterm buffer under it was never rebuilt.
    expect(pane()).toBe(first)
  })

  it('control: the old portal-or-bare host remounts on every live/glance flip', () => {
    zoomHard(remountingHost)

    expect(mounts).toBe(1 + SETTLED_FLIPS)
    expect(unmounts).toBe(SETTLED_FLIPS)
  })
})
