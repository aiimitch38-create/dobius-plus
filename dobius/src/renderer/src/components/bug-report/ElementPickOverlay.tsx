import React, { useEffect, useReducer, useRef } from 'react'
import { createPortal } from 'react-dom'
import { translate } from '@/i18n/i18n'
import { installBugPickInputGate, setBugPickInputHandler } from '@/lib/bug-pick-input-gate'
import {
  BUG_PICK_OVERLAY_ATTR,
  elementPickReducer,
  pickTargetAt,
  type ElementPickState
} from './element-pick-state'

type ElementPickOverlayProps = {
  onPick: (element: HTMLElement) => void
  onCancel: () => void
}

/** Full-window pick layer: hover highlights, click picks, Esc cancels.
 *  It covers the window (embedded browser pages included) and takes every
 *  key and click through the input gate, so nothing reaches the app below. */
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
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    installBugPickInputGate()
    setBugPickInputHandler((event) => {
      if (event.type === 'pointermove') {
        const move = event as PointerEvent
        dispatch({ type: 'hover', element: pickTargetAt(document, move.clientX, move.clientY) })
        // Why stop it too: a drag that began before picking must not keep
        // updating behind the overlay while its pointerup is swallowed.
        event.stopImmediatePropagation()
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.type === 'click') {
        const click = event as MouseEvent
        dispatch({ type: 'click', element: pickTargetAt(document, click.clientX, click.clientY) })
      } else if (event.type === 'keydown') {
        dispatch({ type: 'key', key: (event as KeyboardEvent).key })
      }
    })
    // Why focus the layer: keys typed into an embedded browser page never
    // reach this window; pulling focus here means Esc always works.
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    previousFocus?.blur()
    rootRef.current?.focus({ preventScroll: true })
    return () => {
      setBugPickInputHandler(null)
      // Why: after Esc, typing should go back where it was (a terminal, say).
      if (previousFocus?.isConnected) {
        previousFocus.focus({ preventScroll: true })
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
  const hint = translate('board.report.pickHint', 'Click the broken thing. Press Esc to cancel.')

  return createPortal(
    // Why pointer-events-auto: an open Radix modal sets none on <body>.
    // Why role=dialog: Esc handlers that defer to a stacked dialog (Board
    // studios) see this layer as the top one.
    <div
      ref={rootRef}
      {...{ [BUG_PICK_OVERLAY_ATTR]: '' }}
      role="dialog"
      aria-modal="true"
      aria-label={hint}
      tabIndex={-1}
      className="pointer-events-auto fixed inset-0 z-[2147483000] cursor-crosshair touch-none outline-none"
    >
      {rect ? (
        <div
          className="pointer-events-none absolute rounded-[4px] border-2 border-primary bg-primary/10"
          style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
        />
      ) : null}
      <div
        role="status"
        className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-full border border-border bg-popover px-3 py-1.5 text-xs font-medium text-popover-foreground shadow-md"
      >
        {hint}
      </div>
    </div>,
    document.body
  )
}
