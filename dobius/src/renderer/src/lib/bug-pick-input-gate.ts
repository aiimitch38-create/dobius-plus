/* While "point at the broken thing" is picking, every key and click must
 * belong to the picker. Window capture listeners run in the order they were
 * added, so this gate is installed first (imported first by main.tsx) and
 * hands events to the active picker before any other app listener sees them.
 * Idle, it only checks one variable per event. */

export type BugPickInputHandler = (event: Event) => void

const GATED_EVENTS = [
  'keydown',
  'keyup',
  'keypress',
  'pointerdown',
  'pointerup',
  'pointermove',
  'mousedown',
  'mouseup',
  'click',
  'auxclick',
  'dblclick',
  'contextmenu',
  'dragenter',
  'dragover',
  'drop'
] as const

let handler: BugPickInputHandler | null = null
let installed: Window | null = null

function route(event: Event): void {
  handler?.(event)
}

/** Idempotent. main.tsx calls it at boot; the picker calls it as a fallback. */
export function installBugPickInputGate(win: Window = window): void {
  if (installed) {
    return
  }
  installed = win
  for (const name of GATED_EVENTS) {
    win.addEventListener(name, route, true)
  }
}

/** Test seam. */
export function uninstallBugPickInputGateForTest(): void {
  if (!installed) {
    return
  }
  for (const name of GATED_EVENTS) {
    installed.removeEventListener(name, route, true)
  }
  installed = null
  handler = null
}

export function setBugPickInputHandler(next: BugPickInputHandler | null): void {
  handler = next
}

export function isBugPickActive(): boolean {
  return handler !== null
}
