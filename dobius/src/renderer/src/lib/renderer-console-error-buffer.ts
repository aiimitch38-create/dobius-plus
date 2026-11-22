/* The last few renderer console errors and warnings, kept in memory so a
 * bug report can say what went wrong just before the person pressed the
 * hotkey. Bounded (ring buffer), redacted on the way in, and never written
 * anywhere by itself. */
import { redactBugReportText } from './bug-report-redaction'

export const CONSOLE_ERROR_BUFFER_MAX = 50
const ENTRY_MAX_CHARS = 1_000
const ARG_MAX_CHARS = 400

export type ConsoleErrorEntry = {
  at: number
  level: 'error' | 'warn' | 'uncaught' | 'unhandled-rejection'
  message: string
}

export class ConsoleErrorRing {
  private readonly entries: ConsoleErrorEntry[] = []

  constructor(private readonly max: number = CONSOLE_ERROR_BUFFER_MAX) {}

  push(entry: ConsoleErrorEntry): void {
    this.entries.push({ ...entry, message: entry.message.slice(0, ENTRY_MAX_CHARS) })
    if (this.entries.length > this.max) {
      this.entries.splice(0, this.entries.length - this.max)
    }
  }

  /** Oldest first. */
  snapshot(): ConsoleErrorEntry[] {
    return this.entries.slice()
  }

  clear(): void {
    this.entries.length = 0
  }
}

// Why these budgets: logging a huge object must not freeze the renderer
// while it is turned into text that is cut to 400 characters anyway.
const PRE_REDACT_MAX_CHARS = 20_000
const JSON_MAX_DEPTH = 4
const JSON_MAX_KEYS = 30

/** JSON with a depth, key-count and output budget; cycles become "[cycle]". */
export function boundedStringify(value: unknown, budget = PRE_REDACT_MAX_CHARS): string {
  const seen = new WeakSet<object>()
  let out = ''
  const write = (text: string): boolean => {
    out += text
    return out.length < budget
  }
  const walk = (node: unknown, depth: number): boolean => {
    if (node === null || typeof node !== 'object') {
      const text = typeof node === 'string' ? JSON.stringify(node) : String(node)
      return write(text)
    }
    if (seen.has(node)) {
      return write('"[cycle]"')
    }
    if (depth >= JSON_MAX_DEPTH) {
      return write(Array.isArray(node) ? '[…]' : '{…}')
    }
    seen.add(node)
    const isArray = Array.isArray(node)
    const keys = isArray ? (node as unknown[]).map((_, i) => i) : Object.keys(node)
    if (!write(isArray ? '[' : '{')) {
      return false
    }
    for (let i = 0; i < keys.length && i < JSON_MAX_KEYS; i++) {
      const key = keys[i]
      const prefix = (i ? ',' : '') + (isArray ? '' : `${JSON.stringify(String(key))}:`)
      if (!write(prefix)) {
        return false
      }
      let child: unknown
      try {
        child = (node as Record<string | number, unknown>)[key]
      } catch {
        child = '[unreadable]'
      }
      if (!walk(child, depth + 1)) {
        return false
      }
    }
    if (keys.length > JSON_MAX_KEYS && !write(',"…"')) {
      return false
    }
    return write(isArray ? ']' : '}')
  }
  walk(value, 0)
  return out.slice(0, budget)
}

function rawArg(value: unknown): string {
  if (typeof value === 'string') {
    return value.slice(0, PRE_REDACT_MAX_CHARS)
  }
  if (value instanceof Error) {
    const firstFrames = (value.stack ?? '').split('\n').slice(1, 4).join('\n')
    return `${value.name}: ${value.message}${firstFrames ? `\n${firstFrames}` : ''}`.slice(
      0,
      PRE_REDACT_MAX_CHARS
    )
  }
  return boundedStringify(value)
}

// Why redact before cutting: a cap can split a secret (or a PEM block's END
// marker) so the redactor no longer recognises it.
function formatArg(value: unknown): string {
  return redactBugReportText(rawArg(value)).slice(0, ARG_MAX_CHARS)
}

export function formatConsoleArgs(args: readonly unknown[]): string {
  return args.map(formatArg).join(' ')
}

const ring = new ConsoleErrorRing()
let uninstall: (() => void) | null = null

export function getRecentConsoleErrors(): ConsoleErrorEntry[] {
  return ring.snapshot()
}

/** Wraps console.error/warn and listens for uncaught errors. Idempotent;
 *  returns the uninstaller (tests, HMR). The originals always still run. */
export function installConsoleErrorCapture(target: Window = window): () => void {
  if (uninstall) {
    return uninstall
  }
  const originalError = console.error
  const originalWarn = console.warn
  let inside = false
  const record = (level: ConsoleErrorEntry['level'], args: readonly unknown[]): void => {
    // Why a guard: formatting must never recurse through a logging getter.
    if (inside) {
      return
    }
    inside = true
    try {
      ring.push({ at: Date.now(), level, message: formatConsoleArgs(args) })
    } catch (error) {
      // Why the original: a bad argument must not break the app's own
      // logging, and the unwrapped warn cannot loop back into this ring.
      originalWarn.call(console, '[bug-report] could not record a console entry', error)
    } finally {
      inside = false
    }
  }
  console.error = (...args: unknown[]) => {
    record('error', args)
    originalError.apply(console, args)
  }
  console.warn = (...args: unknown[]) => {
    record('warn', args)
    originalWarn.apply(console, args)
  }
  const onError = (event: ErrorEvent): void => {
    record('uncaught', [event.error ?? event.message])
  }
  const onRejection = (event: PromiseRejectionEvent): void => {
    record('unhandled-rejection', [event.reason])
  }
  target.addEventListener('error', onError)
  target.addEventListener('unhandledrejection', onRejection)
  uninstall = () => {
    console.error = originalError
    console.warn = originalWarn
    target.removeEventListener('error', onError)
    target.removeEventListener('unhandledrejection', onRejection)
    ring.clear()
    uninstall = null
  }
  return uninstall
}
