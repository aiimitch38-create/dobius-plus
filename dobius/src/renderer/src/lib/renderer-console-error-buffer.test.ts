import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CONSOLE_ERROR_BUFFER_MAX,
  ConsoleErrorRing,
  formatConsoleArgs,
  getRecentConsoleErrors,
  installConsoleErrorCapture
} from './renderer-console-error-buffer'

describe('ConsoleErrorRing', () => {
  it('keeps only the newest 50 entries, oldest first', () => {
    const ring = new ConsoleErrorRing()
    for (let i = 0; i < 120; i++) {
      ring.push({ at: i, level: 'error', message: `e${i}` })
    }
    const entries = ring.snapshot()
    expect(CONSOLE_ERROR_BUFFER_MAX).toBe(50)
    expect(entries).toHaveLength(50)
    expect(entries[0].message).toBe('e70')
    expect(entries[49].message).toBe('e119')
  })

  it('caps one entry at 1000 characters', () => {
    const ring = new ConsoleErrorRing(2)
    ring.push({ at: 0, level: 'warn', message: 'x'.repeat(5000) })
    expect(ring.snapshot()[0].message).toHaveLength(1000)
  })
})

describe('installConsoleErrorCapture', () => {
  let uninstall: (() => void) | null = null
  afterEach(() => {
    uninstall?.()
    uninstall = null
  })

  it('records console.error and warn but still calls the originals', () => {
    const original = vi.fn()
    const originalError = console.error
    console.error = original
    try {
      uninstall = installConsoleErrorCapture(new EventTarget() as unknown as Window)
      console.error('boom', new Error('bad thing'))
      expect(original).toHaveBeenCalledTimes(1)
      const [entry] = getRecentConsoleErrors()
      expect(entry.level).toBe('error')
      expect(entry.message).toContain('boom Error: bad thing')
    } finally {
      uninstall?.()
      uninstall = null
      console.error = originalError
    }
  })

  it('formats objects as bounded JSON', () => {
    expect(formatConsoleArgs([{ a: 1 }, 'x'])).toBe('{"a":1} x')
    expect(formatConsoleArgs(['y'.repeat(1000)])).toHaveLength(400)
  })
})
