// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BoardCard, BoardState } from '@/store/slices/board'
import { useBoardSelection } from './use-board-selection'
import type { BoardSelection } from './use-board-selection'
import { useBoardSnapGuides } from './board-snap-guides'

const { state } = vi.hoisted(() => ({
  state: { boardsByWorktree: {} as Record<string, BoardState>, moveCards: vi.fn() }
}))
vi.mock('@/store', () => ({ useAppStore: { getState: () => state } }))
vi.mock('./board-history-delete', () => ({ removeCardsWithUndo: vi.fn() }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
let selection: BoardSelection

function Harness({ worktreeId }: { worktreeId: string }): null {
  selection = useBoardSelection(worktreeId, 'select')
  return null
}
function render(worktreeId = 'wt'): void {
  act(() => root.render(<Harness worktreeId={worktreeId} />))
}
beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  state.moveCards.mockClear()
  const cards = ['a', 'b'].map((id, index) => ({
    id,
    x: index * 400,
    y: 0,
    w: 200,
    h: 150
  })) as BoardCard[]
  const board = { cards, viewport: { x: 0, y: 0, zoom: 1 } } as BoardState
  state.boardsByWorktree = { wt: board, other: board }
  render()
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

it('a new card press discards a previous unfinished drag cache', () => {
  act(() => {
    selection.onSelect('a', false)
    selection.onDragBy('a', 10, 0)
  })
  act(() => selection.onSelect('b', false))
  act(() => selection.onDragBy('b', 10, 0))
  expect(state.moveCards).toHaveBeenLastCalledWith('wt', ['b'], 10, 0)
})

it('workspace change clears cached drag IDs, selection and snap guides', () => {
  act(() => selection.onSelect('a', false))
  act(() => selection.onDragBy('a', 10, 0))
  expect(useBoardSnapGuides.getState().guides.length).toBeGreaterThan(0)
  render('other')
  expect(selection.selectedIds.size).toBe(0)
  expect(useBoardSnapGuides.getState().guides).toEqual([])
  act(() => selection.onDragBy('b', 10, 0))
  expect(state.moveCards).toHaveBeenLastCalledWith('other', ['b'], 10, 0)
})

it('preserves a selected group throughout its drag and resets on drag end', () => {
  act(() => selection.selectOnly(['a', 'b']))
  act(() => selection.onSelect('a', false))
  act(() => {
    selection.onDragBy('a', 10, 0)
    selection.onDragBy('a', 10, 0)
  })
  expect(state.moveCards).toHaveBeenLastCalledWith('wt', ['a', 'b'], 10, 0)
  act(() => {
    selection.onDragEnd()
    selection.selectOnly(['b'])
  })
  act(() => selection.onDragBy('b', 10, 0))
  expect(state.moveCards).toHaveBeenLastCalledWith('wt', ['b'], 10, 0)
})
