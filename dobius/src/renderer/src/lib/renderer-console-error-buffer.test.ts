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

describe('formatConsoleArgs redaction and bounds', () => {
  it('redacts a PEM key that the 400-character cap would cut', () => {
    const pem = `-----BEGIN PRIVATE KEY-----\n${'Q'.repeat(300)}\n-----END PRIVATE KEY-----`
    const text = formatConsoleArgs([`${'x'.repeat(200)} ${pem}`])
    expect(text).not.toContain('QQQQ')
  })

  it('does not walk a huge object graph and survives cycles', async () => {
    const { boundedStringify } = await import('./renderer-console-error-buffer')
    const big: Record<string, unknown> = {}
    for (let i = 0; i < 100_000; i++) {
      big[`k${i}`] = { nested: { deeper: { deepest: { gone: i } } } }
    }
    big.self = big
    const out = boundedStringify(big, 2000)
    expect(out.length).toBeLessThanOrEqual(2000)
    expect(out).toContain('"k0":')
    const cyclic: Record<string, unknown> = { a: 1 }
    cyclic.me = cyclic
    expect(boundedStringify(cyclic)).toBe('{"a":1,"me":"[cycle]"}')
  })

  it('redacts a token inside a logged object', () => {
    expect(
      formatConsoleArgs([{ headers: { authorization: 'Bearer abc' }, accessToken: 'zzz' }])
    ).not.toMatch(/abc|zzz/)
  })
})

describe('secret keys in logged objects', () => {
  it('redacts a long password value that the budget would cut mid-string', () => {
    const text = formatConsoleArgs([{ user: 'carson', password: 'p'.repeat(21_000) }])
    expect(text).toContain('"password":"[redacted]"')
    expect(text).not.toContain('ppp')
  })

  it('does not enumerate a huge array', async () => {
    const { boundedStringify } = await import('./renderer-console-error-buffer')
    const huge = Array.from({ length: 5_000_000 }, () => 1)
    expect(boundedStringify(huge, 500)).toMatch(/^\[1,1,/)
  })
})
