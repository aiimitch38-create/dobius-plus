import React, { useEffect, useReducer, useRef } from 'react'
import { createPortal } from 'react-dom'
import { translate } from '@/i18n/i18n'
import {
  BUG_PICK_OVERLAY_ATTR,
  elementPickReducer,
  resolvePickTarget,
  type ElementPickState
} from './element-pick-state'

type ElementPickOverlayProps = {
  onPick: (element: HTMLElement) => void
  onCancel: () => void
}

const POINTER_EVENTS = [
  'pointerdown',
  'pointerup',
  'mousedown',
  'mouseup',
  'dblclick',
  'contextmenu'
]

function elementAt(x: number, y: number): HTMLElement | null {
  return resolvePickTarget(document.elementFromPoint(x, y))
}

/** Full-window pick layer: hover highlights, click picks, Esc cancels.
 *  While it is up, clicks and keys never reach the app underneath. */
export function ElementPickOverlay({
  onPick,
  onCancel
}: ElementPickOverlayProps): React.JSX.Element {
  const [state, dispatch] = useReducer(elementPickReducer<HTMLElement>, {
    phase: 'picking',
    hovered: null
  } as ElementPickState<HTMLElement>)
  const callbacks = useRef({ onPick, onCancel })
  callbacks.current = { onPick, onCancel }
  const settled = useRef(false)

  useEffect(() => {
    const swallow = (event: Event): void => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const onMove = (event: PointerEvent): void => {
      dispatch({ type: 'hover', element: elementAt(event.clientX, event.clientY) })
    }
    const onClick = (event: MouseEvent): void => {
      swallow(event)
      dispatch({ type: 'click', element: elementAt(event.clientX, event.clientY) })
    }
    // Why every key: typing while picking must not land in a terminal or
    // fire an app shortcut behind the overlay.
    const onKey = (event: KeyboardEvent): void => {
      swallow(event)
      if (event.type === 'keydown') {
        dispatch({ type: 'key', key: event.key })
      }
    }
    const previousCursor = document.documentElement.style.cursor
    document.documentElement.style.cursor = 'crosshair'
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('click', onClick, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey, true)
    for (const name of POINTER_EVENTS) {
      window.addEventListener(name, swallow, true)
    }
    return () => {
      document.documentElement.style.cursor = previousCursor
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('click', onClick, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
      for (const name of POINTER_EVENTS) {
        window.removeEventListener(name, swallow, true)
      }
    }
  }, [])

  useEffect(() => {
    if (settled.current) {
      return
    }
    if (state.phase === 'picked') {
      settled.current = true
      callbacks.current.onPick(state.element)
    } else if (state.phase === 'idle') {
      settled.current = true
      callbacks.current.onCancel()
    }
  }, [state])

  const hovered = state.phase === 'picking' ? state.hovered : null
  const rect = hovered?.getBoundingClientRect() ?? null

  return createPortal(
    <div
      {...{ [BUG_PICK_OVERLAY_ATTR]: '' }}
      className="pointer-events-none fixed inset-0 z-[2147483000]"
      role="presentation"
    >
      {rect ? (
        <div
          className="absolute rounded-[4px] border-2 border-primary bg-primary/10"
          style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
        />
      ) : null}
      <div
        role="status"
        className="absolute top-3 left-1/2 -translate-x-1/2 rounded-full border border-border bg-popover px-3 py-1.5 text-xs font-medium text-popover-foreground shadow-md"
      >
        {translate('board.report.pickHint', 'Click the broken thing. Press Esc to cancel.')}
      </div>
    </div>,
    document.body
  )
}
