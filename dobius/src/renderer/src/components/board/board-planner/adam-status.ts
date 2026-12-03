import { useSyncExternalStore } from 'react'
import { ADAM_PROGRESS_PHRASES, isAdamProgressStep } from '../../../../../shared/adam-progress'

// Whether Hermes is tidying (compacting) ADAM's context inside his running turn.
// Main sends every change; the first subscriber also asks once, for a window
// that opened mid-compaction.

let compacting = false
let progress: string | null = null
let started = false
const listeners = new Set<() => void>()

function set(next: boolean, step?: unknown): void {
  const text = isAdamProgressStep(step) ? ADAM_PROGRESS_PHRASES[step] : null
  if (next !== compacting || text !== progress) {
    compacting = next
    progress = text
    for (const listener of listeners) {
      listener()
    }
  }
}

function start(): void {
  if (started) {
    return
  }
  const jarvis = typeof window === 'undefined' ? undefined : window.api?.jarvis
  if (!jarvis?.onAdamStatus) {
    return
  }
  started = true
  jarvis.onAdamStatus((status) => set(status.compacting, status.progress))
  void jarvis
    .adamStatusGet?.()
    .then((status) => set(status.compacting, status.progress))
    .catch(() => undefined)
}

function subscribe(listener: () => void): () => void {
  start()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Read at event time (the planner's send path). */
export function isAdamCompacting(): boolean {
  start()
  return compacting
}

export function useAdamCompacting(): boolean {
  return useSyncExternalStore(subscribe, () => compacting)
}

export function useAdamProgress(): string | null {
  return useSyncExternalStore(subscribe, () => progress)
}

/** Tests only: drive the state without the preload bridge. */
export function setAdamCompactingForTest(next: boolean): void {
  set(next)
}
