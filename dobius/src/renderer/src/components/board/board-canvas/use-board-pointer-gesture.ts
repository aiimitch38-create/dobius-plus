import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'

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
    const cancel = (): void => finish(null)
    const onRelease = (event: PointerEvent): void => {
      if (gesture.current?.pointerId === event.pointerId) {
        finish(event.type === 'pointerup' ? event : null)
      }
    }
    const onMove = (event: PointerEvent): void => {
      if (event.buttons === 0 && gesture.current?.pointerId === event.pointerId) {
        cancel()
      }
    }
    const onPress = (event: PointerEvent): void => {
      if (gesture.current?.pointerId === event.pointerId) {
        cancel()
      }
    }
    // Capture sees releases over portals/terminals that stop bubbling. It also
    // clears a stale gesture before a button-free move reaches any board caller.
    window.addEventListener('pointerup', onRelease, true)
    window.addEventListener('pointercancel', onRelease, true)
    window.addEventListener('lostpointercapture', onRelease, true)
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerdown', onPress, true)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('pointerup', onRelease, true)
      window.removeEventListener('pointercancel', onRelease, true)
      window.removeEventListener('lostpointercapture', onRelease, true)
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerdown', onPress, true)
      window.removeEventListener('blur', cancel)
      cancel()
    }
  }, [])

  return gesture
}
