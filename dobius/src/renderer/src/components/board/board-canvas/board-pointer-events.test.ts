// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { subscribeBoardPointerEvents } from './board-pointer-events'

it('keeps global listeners bounded with many cards and removes them after the last unmount', () => {
  const added = vi.spyOn(window, 'addEventListener')
  const removed = vi.spyOn(window, 'removeEventListener')
  const finishes = Array.from({ length: 100 }, () => vi.fn())
  const unsubscribes = finishes.map((finish, pointerId) =>
    subscribeBoardPointerEvents({ pointerId: () => pointerId, finish })
  )
  try {
    expect(added).toHaveBeenCalledTimes(6)
    window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 42 }))
    expect(finishes[42]).toHaveBeenCalledWith(null)
    expect(finishes.filter((finish) => finish.mock.calls.length)).toHaveLength(1)
    for (const unsubscribe of unsubscribes.slice(0, -1)) {
      unsubscribe()
    }
    expect(removed).not.toHaveBeenCalled()
    unsubscribes.at(-1)!()
    expect(removed).toHaveBeenCalledTimes(6)
  } finally {
    for (const unsubscribe of unsubscribes) {
      unsubscribe()
    }
    added.mockRestore()
    removed.mockRestore()
  }
})
