// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ElementPickOverlay } from './ElementPickOverlay'

let underPointer: Element | null = null

beforeEach(() => {
  underPointer = null
  document.elementFromPoint = vi.fn(() => underPointer)
})

afterEach(cleanup)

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
})
