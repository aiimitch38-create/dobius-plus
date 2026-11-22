/* Pick mode for "point at the broken thing": a small state machine kept
 * free of the DOM so hover, click and Esc are testable on their own.
 * T is the element type (HTMLElement in the app, anything in tests). */

export type ElementPickState<T> =
  | { phase: 'idle' }
  | { phase: 'picking'; hovered: T | null }
  | { phase: 'picked'; element: T }

export type ElementPickAction<T> =
  | { type: 'start' }
  | { type: 'hover'; element: T | null }
  | { type: 'click'; element: T | null }
  | { type: 'key'; key: string }
  | { type: 'cancel' }
  | { type: 'reset' }

export const ELEMENT_PICK_IDLE = { phase: 'idle' } as const

export function elementPickReducer<T>(
  state: ElementPickState<T>,
  action: ElementPickAction<T>
): ElementPickState<T> {
  switch (action.type) {
    case 'start':
      return { phase: 'picking', hovered: null }
    case 'reset':
    case 'cancel':
      return ELEMENT_PICK_IDLE
    case 'hover':
      if (state.phase !== 'picking' || state.hovered === action.element) {
        return state
      }
      return { phase: 'picking', hovered: action.element }
    case 'click': {
      if (state.phase !== 'picking') {
        return state
      }
      // Why fall back to hovered: a click on the overlay's own label resolves
      // to nothing, but the highlight shows what the person meant.
      const element = action.element ?? state.hovered
      return element ? { phase: 'picked', element } : state
    }
    case 'key':
      return state.phase === 'picking' && action.key === 'Escape' ? ELEMENT_PICK_IDLE : state
    default:
      return state
  }
}

export const BUG_PICK_OVERLAY_ATTR = 'data-bug-pick-overlay'

/** The element under the pointer, skipping the overlay itself and the page root. */
export function resolvePickTarget(target: Element | null): HTMLElement | null {
  if (!target || !(target instanceof HTMLElement)) {
    return null
  }
  if (target.closest(`[${BUG_PICK_OVERLAY_ATTR}]`)) {
    return null
  }
  if (target === document.body || target === document.documentElement) {
    return null
  }
  return target
}
