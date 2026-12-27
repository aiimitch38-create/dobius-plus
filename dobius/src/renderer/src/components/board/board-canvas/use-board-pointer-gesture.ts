import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { subscribeBoardPointerEvents } from './board-pointer-events'

/** A release is supplied only for a completed gesture; interruption supplies null. */
export function useBoardPointerGesture<T extends { pointerId: number }>(
  onEnd?: (gesture: T, release: PointerEvent | null) => void
): RefObject<T | null> {
  const gesture = useRef<T | null>(null)
  const onEndRef = useRef(onEnd)
  onEndRef.current = onEnd

  useEffect(() => {
    const finish = (release: PointerEvent | null): void => {
      const active = gesture.current
      if (active) {
        gesture.current = null
        onEndRef.current?.(active, release)
      }
    }
    // Capture sees releases over portals/terminals that stop bubbling. It also
    // clears a stale gesture before a button-free move reaches any board caller.
    const unsubscribe = subscribeBoardPointerEvents({
      pointerId: () => gesture.current?.pointerId,
      finish
    })
    return () => {
      unsubscribe()
      finish(null)
    }
  }, [])

  return gesture
}
