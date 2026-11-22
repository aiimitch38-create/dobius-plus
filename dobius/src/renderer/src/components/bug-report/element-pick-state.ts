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

function isOverlay(element: Element): boolean {
  return element.closest(`[${BUG_PICK_OVERLAY_ATTR}]`) !== null
}

/** The nearest HTML element (an SVG icon resolves to its button), never the
 *  overlay itself or the page root. */
export function resolvePickTarget(target: Element | null): HTMLElement | null {
  let current: Element | null = target
  while (current && !(current instanceof HTMLElement)) {
    current = current.parentElement
  }
  if (!current || isOverlay(current)) {
    return null
  }
  if (current === document.body || current === document.documentElement) {
    return null
  }
  return current
}

/** The topmost pickable element at a point, looking through the overlay. */
export function pickTargetAt(doc: Document, x: number, y: number): HTMLElement | null {
  const stack =
    typeof doc.elementsFromPoint === 'function'
      ? doc.elementsFromPoint(x, y)
      : [doc.elementFromPoint(x, y)].filter((el): el is Element => el !== null)
  for (const element of stack) {
    if (isOverlay(element)) {
      continue
    }
    return resolvePickTarget(element)
  }
  return null
}
