type GestureSubscription = {
  pointerId: () => number | undefined
  finish: (release: PointerEvent | null) => void
}

const subscriptions = new Set<GestureSubscription>()
const pointerEvents = [
  'pointerup',
  'pointercancel',
  'lostpointercapture',
  'pointermove',
  'pointerdown'
] as const

function onPointer(event: PointerEvent): void {
  for (const subscription of subscriptions) {
    if (subscription.pointerId() !== event.pointerId) {
      continue
    }
    if (event.type === 'pointermove' && event.buttons !== 0) {
      continue
    }
    subscription.finish(event.type === 'pointerup' ? event : null)
  }
}

function onBlur(): void {
  for (const subscription of subscriptions) {
    subscription.finish(null)
  }
}

export function subscribeBoardPointerEvents(subscription: GestureSubscription): () => void {
  // One capture listener set serves the Board, rather than six per card/resize handle.
  if (subscriptions.size === 0) {
    for (const type of pointerEvents) {
      window.addEventListener(type, onPointer, true)
    }
    window.addEventListener('blur', onBlur)
  }
  subscriptions.add(subscription)
  return () => {
    if (!subscriptions.delete(subscription)) {
      return
    }
    if (subscriptions.size === 0) {
      for (const type of pointerEvents) {
        window.removeEventListener(type, onPointer, true)
      }
      window.removeEventListener('blur', onBlur)
    }
  }
}
