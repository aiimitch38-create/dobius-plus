// @vitest-environment happy-dom
import { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BoardCanvas } from './BoardCanvas'
import { BoardCardFrame } from '../cards/BoardCardFrame'
import { GroupFrame } from '../cards/GroupFrame'
import type { BoardCard } from '@/store/slices/board'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const pointer = (type: string, x = 10, buttons = 1, pointerId = 1): PointerEvent =>
  new PointerEvent(type, { bubbles: true, pointerId, button: 0, buttons, clientX: x, clientY: 10 })

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
const moved = vi.fn()
const ended = vi.fn()

beforeEach(() => {
  moved.mockClear()
  ended.mockClear()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  Element.prototype.setPointerCapture = vi.fn()
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function renderGesture(kind: 'card' | 'resize' | 'group' | 'canvas'): HTMLElement {
  const card = { id: 'a', x: 0, y: 0, w: 300, h: 200, z: 1 } as BoardCard
  act(() =>
    root.render(
      kind === 'canvas' ? (
        <BoardCanvas
          viewport={{ x: 0, y: 0, zoom: 1 }}
          containerRef={createRef()}
          onViewportChange={moved}
          onMarquee={vi.fn()}
        />
      ) : kind === 'group' ? (
        <GroupFrame
          group={{ id: 'g', name: 'Group', cardIds: ['a'], color: 'blue' }}
          cards={[card]}
          zoom={1}
          onDragBy={moved}
        />
      ) : (
        <BoardCardFrame
          rect={card}
          z={1}
          zoom={1}
          title="Console"
          icon={null}
          selected={kind === 'resize'}
          onSelect={() => {}}
          onDragBy={moved}
          onDragEnd={ended}
          onResize={moved}
        >
          <div />
        </BoardCardFrame>
      )
    )
  )
  return container.querySelector<HTMLElement>(
    kind === 'canvas'
      ? '[data-board-canvas]'
      : kind === 'group'
        ? '[data-board-group-tab]'
        : kind === 'resize'
          ? '[aria-hidden]'
          : '[data-board-card-header]'
  )!
}

describe.each(['card', 'resize', 'group', 'canvas'] as const)('%s gesture cleanup', (kind) => {
  it.each([
    'lostpointercapture',
    'pointercancel',
    'outside release',
    'button-free move',
    'new press',
    'blur'
  ])('stops moving after %s and allows a fresh drag', (reason) => {
    const target = renderGesture(kind)
    act(() => {
      target.dispatchEvent(pointer('pointerdown'))
      target.dispatchEvent(pointer('pointermove', 30))
    })
    expect(moved).toHaveBeenCalledTimes(1)
    act(() => {
      if (reason === 'outside release') {
        // A terminal or portal can stop bubbling before the board hears the release.
        const stop = (e: Event): void => e.stopPropagation()
        document.body.addEventListener('pointerup', stop, { once: true })
        document.body.dispatchEvent(pointer('pointerup', 30, 0))
      } else if (reason === 'button-free move') {
        target.dispatchEvent(pointer('pointermove', 50, 0))
      } else if (reason === 'new press') {
        document.body.dispatchEvent(pointer('pointerdown'))
      } else if (reason === 'blur') {
        window.dispatchEvent(new Event('blur'))
      } else {
        target.dispatchEvent(pointer(reason, 30))
      }
      target.dispatchEvent(pointer('pointermove', 60))
    })
    expect(moved).toHaveBeenCalledTimes(1)
    if (kind === 'card') {
      expect(ended).toHaveBeenCalledTimes(1)
    }
    act(() => {
      target.dispatchEvent(pointer('pointerdown', 60))
      target.dispatchEvent(pointer('pointermove', 80))
    })
    expect(moved).toHaveBeenCalledTimes(2)
  })

  it('ignores another pointer ending', () => {
    const target = renderGesture(kind)
    act(() => {
      target.dispatchEvent(pointer('pointerdown'))
      target.dispatchEvent(pointer('pointermove', 30))
      target.dispatchEvent(pointer('lostpointercapture', 30, 1, 2))
      document.body.dispatchEvent(pointer('pointerup', 30, 0, 2))
      target.dispatchEvent(pointer('pointermove', 50))
    })
    expect(moved).toHaveBeenCalledTimes(2)
  })
})

it('cancels a right-drag marquee on capture loss without selecting', () => {
  const onMarquee = vi.fn()
  const ref = createRef<HTMLDivElement>()
  act(() =>
    root.render(
      <BoardCanvas
        viewport={{ x: 0, y: 0, zoom: 1 }}
        containerRef={ref}
        onViewportChange={moved}
        onMarquee={onMarquee}
      />
    )
  )
  const event = (type: string, x: number): PointerEvent =>
    new PointerEvent(type, {
      bubbles: true,
      pointerId: 1,
      button: 2,
      buttons: 2,
      clientX: x,
      clientY: 10
    })
  act(() => {
    ref.current!.dispatchEvent(event('pointerdown', 10))
    ref.current!.dispatchEvent(event('pointermove', 50))
  })
  const box = container.querySelector<HTMLElement>('[data-board-marquee]')!
  expect(box.style.display).toBe('block')
  act(() => {
    ref.current!.dispatchEvent(event('lostpointercapture', 50))
    ref.current!.dispatchEvent(event('pointermove', 70))
  })
  expect(box.style.display).toBe('none')
  expect(onMarquee).not.toHaveBeenCalled()
})
