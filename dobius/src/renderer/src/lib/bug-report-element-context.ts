/* What a picked element tells a fix agent: which React components rendered
 * it, where it sits in the DOM, what view was open, and what went wrong just
 * before (console errors, main's log tail). Everything that leaves here as
 * report text goes through the shared secret redactor. */
import { redactString } from '../../../shared/secret-redactor'
import type { ConsoleErrorEntry } from './renderer-console-error-buffer'

export const BUG_REPORT_CONTEXT_MAX = 5_000
const CHAIN_MAX = 10
const DOM_DEPTH_MAX = 8
const CONSOLE_ENTRIES_MAX = 15
const LOG_LINES_MAX = 20
const LABEL_MAX = 80

type FiberLike = {
  type?: unknown
  elementType?: unknown
  return?: FiberLike | null
}

type NamedType = { displayName?: unknown; name?: unknown; render?: unknown; type?: unknown }

const SKIPPED_COMPONENT_NAMES =
  /^(Fragment|Root|Routes|Route|Outlet|Provider|Consumer|Profiler|Suspense|StrictMode|Slot|SlotClone|Primitive|Presence|Portal)$/

// Why: Rollup renames a clashing top-level function to `Name$1`; the packaged
// renderer keeps names (electron-vite does not minify it), so stripping the
// suffix is all it takes to make names match the source (plan 5.4).
export function normalizeComponentName(name: string): string {
  return name.replace(/\$\d+$/, '')
}

function nameOf(type: unknown, depth = 0): string | null {
  if (!type || typeof type === 'string' || depth > 2) {
    return null
  }
  if (typeof type !== 'function' && typeof type !== 'object') {
    return null
  }
  const named = type as NamedType
  for (const candidate of [named.displayName, named.name]) {
    if (typeof candidate === 'string' && candidate) {
      return candidate
    }
  }
  // forwardRef keeps the component in .render, memo in .type.
  return nameOf(named.render, depth + 1) ?? nameOf(named.type, depth + 1)
}

function fiberOf(element: Element): FiberLike | null {
  let current: Element | null = element
  while (current) {
    for (const key of Object.keys(current)) {
      if (key.startsWith('__reactFiber$')) {
        return (current as unknown as Record<string, FiberLike | null>)[key] ?? null
      }
    }
    current = current.parentElement
  }
  return null
}

/** Component names from the outermost to the picked element's own. */
export function getReactComponentChain(element: Element, max = CHAIN_MAX): string[] {
  const names: string[] = []
  let fiber = fiberOf(element)
  let guard = 0
  while (fiber && names.length < max && guard < 500) {
    guard += 1
    const raw = nameOf(fiber.type ?? fiber.elementType)
    const name = raw ? normalizeComponentName(raw) : null
    if (
      name &&
      name.length > 1 &&
      /^[A-Z]/.test(name) &&
      !SKIPPED_COMPONENT_NAMES.test(name) &&
      names.at(-1) !== name
    ) {
      names.push(name)
    }
    fiber = fiber.return ?? null
  }
  return names.toReversed()
}

const SIMPLE_TOKEN = /^[A-Za-z][\w-]{0,40}$/

function segmentOf(element: Element): string {
  let segment = element.tagName.toLowerCase()
  if (element.id && SIMPLE_TOKEN.test(element.id)) {
    return `${segment}#${element.id}`
  }
  const testId = element.getAttribute('data-testid')
  if (testId && SIMPLE_TOKEN.test(testId)) {
    segment += `[data-testid="${testId}"]`
  }
  const classes = Array.from(element.classList).filter((name) => SIMPLE_TOKEN.test(name))
  if (classes.length) {
    segment += `.${classes.slice(0, 2).join('.')}`
  }
  const parent = element.parentElement
  if (parent) {
    const sameTag = Array.from(parent.children).filter((child) => child.tagName === element.tagName)
    if (sameTag.length > 1) {
      segment += `:nth-of-type(${sameTag.indexOf(element) + 1})`
    }
  }
  return segment
}

/** A short CSS-like path from the nearest id'd ancestor (or body) down. */
export function getDomPath(element: Element, maxDepth = DOM_DEPTH_MAX): string {
  const segments: string[] = []
  let current: Element | null = element
  while (current && current !== document.body && segments.length < maxDepth) {
    const segment = segmentOf(current)
    segments.unshift(segment)
    if (segment.includes('#')) {
      break
    }
    current = current.parentElement
  }
  return segments.join(' > ')
}

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** What the person would call the element: its label or visible text. */
export function getElementLabel(element: Element): string {
  const label =
    element.getAttribute('aria-label') ||
    element.getAttribute('title') ||
    (element instanceof HTMLElement ? element.innerText : '') ||
    element.textContent ||
    ''
  return collapse(label).slice(0, LABEL_MAX)
}

// Why an extra pass: the shared redactor's labeled rule needs `key: value`;
// JSON from a console argument writes `"token":"…"` and would slip through.
const QUOTED_SECRET_KEY =
  /"([\w-]*(?:api[-_]?key|token|secret|password|authorization|cookie)[\w-]*)"\s*:\s*"(?:[^"\\]|\\.)*"/gi

export function redactBugReportText(text: string): string {
  return redactString(text).replace(QUOTED_SECRET_KEY, '"$1":"[redacted]"')
}

export type BugReportElementCapture = {
  label: string
  tag: string
  role: string | null
  components: string[]
  domPath: string
  rect: { x: number; y: number; width: number; height: number }
}

export function captureElement(element: HTMLElement): BugReportElementCapture {
  const box = element.getBoundingClientRect()
  return {
    label: getElementLabel(element),
    tag: element.tagName.toLowerCase(),
    role: element.getAttribute('role'),
    components: getReactComponentChain(element),
    domPath: getDomPath(element),
    rect: {
      x: Math.round(box.left),
      y: Math.round(box.top),
      width: Math.round(box.width),
      height: Math.round(box.height)
    }
  }
}

export type BugReportContextInput = {
  element: BugReportElementCapture
  view: string
  consoleErrors: readonly ConsoleErrorEntry[]
  logTail: readonly string[]
}

function clock(at: number): string {
  return new Date(at).toISOString().slice(11, 19)
}

/** The plain-text evidence block for the card, redacted and bounded. */
export function buildBugReportContext(input: BugReportContextInput): string {
  const { element } = input
  const tag = element.role ? `<${element.tag} role="${element.role}">` : `<${element.tag}>`
  const lines = [
    'Picked element',
    `- Element: ${tag}${element.label ? ` "${element.label}"` : ''}`,
    `- Components: ${element.components.length ? element.components.join(' > ') : 'unknown'}`,
    `- DOM path: ${element.domPath || 'unknown'}`,
    `- View: ${input.view}`,
    `- Box: ${element.rect.width}x${element.rect.height} at (${element.rect.x}, ${element.rect.y})`
  ]
  const errors = input.consoleErrors.slice(-CONSOLE_ENTRIES_MAX)
  lines.push(
    '',
    errors.length ? `Recent console errors (last ${errors.length})` : 'Recent console errors: none'
  )
  for (const entry of errors) {
    // Why redact before collapsing: the .env rule matches at a line start.
    lines.push(
      `- ${clock(entry.at)} ${entry.level}: ${collapse(redactBugReportText(entry.message))}`
    )
  }
  const tail = input.logTail.slice(-LOG_LINES_MAX)
  if (tail.length) {
    lines.push('', `Main log tail (last ${tail.length} lines)`, ...tail)
  }
  return redactBugReportText(lines.join('\n')).slice(0, BUG_REPORT_CONTEXT_MAX)
}

/** The name used in the card title: the label, else the innermost component. */
export function pickedElementName(element: BugReportElementCapture): string {
  return element.label || element.components.at(-1) || element.tag
}

/** "Board / kanban", "Terminal", ...: where the person was. */
export function describeAppView(
  activeView: string,
  boardStudio: string | null | undefined
): string {
  if (activeView === 'board') {
    return boardStudio ? `Board / ${boardStudio}` : 'Board'
  }
  return activeView ? activeView.charAt(0).toUpperCase() + activeView.slice(1) : 'unknown'
}
