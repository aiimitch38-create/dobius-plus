// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  installBugPickInputGate,
  uninstallBugPickInputGateForTest
} from '@/lib/bug-pick-input-gate'
import { ElementPickOverlay } from './ElementPickOverlay'

let underPointer: Element | null = null

beforeEach(() => {
  underPointer = null
  // Why through the overlay: the real layer is on top, so it comes first.
  document.elementsFromPoint = vi.fn(() => {
    const overlay = document.querySelector('[data-bug-pick-overlay]')
    return [overlay, underPointer].filter((el): el is Element => el !== null)
  })
})

afterEach(() => {
  cleanup()
  uninstallBugPickInputGateForTest()
})

function setup(): {
  target: HTMLButtonElement
  appClick: ReturnType<typeof vi.fn>
  onPick: ReturnType<typeof vi.fn>
  onCancel: ReturnType<typeof vi.fn>
} {
  const appClick = vi.fn()
  const onPick = vi.fn()
  const onCancel = vi.fn()
  render(
    <>
      <button type="button" onClick={appClick}>
        Broken
      </button>
      <ElementPickOverlay onPick={onPick} onCancel={onCancel} />
    </>
  )
  const target = document.querySelector('button') as HTMLButtonElement
  return { target, appClick, onPick, onCancel }
}

describe('ElementPickOverlay', () => {
  it('highlights the hovered element', () => {
    setup()
    underPointer = document.querySelector('button')
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 5, clientY: 5 }))
    })
    expect(document.querySelector('[data-bug-pick-overlay] .border-primary')).not.toBeNull()
  })

  it('picks the clicked element and the app never sees the click', () => {
    const { target, appClick, onPick, onCancel } = setup()
    underPointer = target
    act(() => {
      target.click()
    })
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick).toHaveBeenCalledWith(target)
    expect(appClick).not.toHaveBeenCalled()
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('cancels on Esc and keeps keys away from the app', () => {
    const { onPick, onCancel } = setup()
    const appKey = vi.fn()
    document.addEventListener('keydown', appKey)
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    document.removeEventListener('keydown', appKey)
    expect(appKey).not.toHaveBeenCalled()
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onPick).not.toHaveBeenCalled()
  })

  it('gets Esc before a window listener added after boot (Board studio guard)', () => {
    // Boot order: main.tsx installs the gate before any other listener.
    installBugPickInputGate()
    const studioClose = vi.fn()
    const studioGuard = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopImmediatePropagation()
        studioClose()
      }
    }
    window.addEventListener('keydown', studioGuard, true)
    const { onCancel } = setup()
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    window.removeEventListener('keydown', studioGuard, true)
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(studioClose).not.toHaveBeenCalled()
  })

  it('picks the button when the pointer is over its SVG icon', () => {
    const { target, onPick } = setup()
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    target.append(svg)
    underPointer = svg
    act(() => {
      svg.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(onPick).toHaveBeenCalledWith(target)
  })

  it('takes focus so keys cannot stay in an embedded page', () => {
    setup()
    expect(document.activeElement?.hasAttribute('data-bug-pick-overlay')).toBe(true)
  })
})
