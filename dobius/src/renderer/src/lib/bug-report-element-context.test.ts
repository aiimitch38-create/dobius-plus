// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  BUG_REPORT_CONTEXT_MAX,
  buildBugReportContext,
  describeAppView,
  getDomPath,
  getReactComponentChain,
  normalizeComponentName,
  redactBugReportText,
  type BugReportElementCapture
} from './bug-report-element-context'

const FAKE_ANTHROPIC = `sk-ant-api03-${'A'.repeat(48)}`
const FAKE_GITHUB = `ghp_${'b'.repeat(36)}`

function element(overrides: Partial<BugReportElementCapture> = {}): BugReportElementCapture {
  return {
    label: 'Save',
    tag: 'button',
    role: null,
    components: ['BoardPage', 'SaveButton'],
    domPath: 'div#root > button',
    rect: { x: 10, y: 20, width: 80, height: 24 },
    ...overrides
  }
}

describe('buildBugReportContext', () => {
  it('lists the element, its components, DOM path, view, errors and log tail', () => {
    const text = buildBugReportContext({
      element: element(),
      view: 'Board / kanban',
      consoleErrors: [{ at: Date.UTC(2026, 10, 22, 4, 31, 2), level: 'error', message: 'kaput' }],
      logTail: ['{"name":"pty.spawn","status":"error"}']
    })
    expect(text).toContain('- Element: <button> "Save"')
    expect(text).toContain('- Components: BoardPage > SaveButton')
    expect(text).toContain('- DOM path: div#root > button')
    expect(text).toContain('- View: Board / kanban')
    expect(text).toContain('- 04:31:02 error: kaput')
    expect(text).toContain('Main log tail (last 1 lines)')
  })

  it('removes fake tokens from console errors and the log tail', () => {
    const text = buildBugReportContext({
      element: element(),
      view: 'Board',
      consoleErrors: [
        { at: 0, level: 'error', message: `request failed with key ${FAKE_ANTHROPIC}` },
        { at: 0, level: 'warn', message: 'DOBIUS_SECRET=hunter2\nnext line' }
      ],
      logTail: [
        `{"msg":"auth","token":"abc.def.ghi"}`,
        `Authorization: Bearer ${FAKE_GITHUB}`,
        'https://carson:pa55@example.com/repo'
      ]
    })
    expect(text).not.toContain(FAKE_ANTHROPIC)
    expect(text).not.toContain(FAKE_GITHUB)
    expect(text).not.toContain('hunter2')
    expect(text).not.toContain('abc.def.ghi')
    expect(text).not.toContain('pa55')
    expect(text).toContain('[redacted:anthropic-key]')
  })

  it('stays within its size cap', () => {
    const text = buildBugReportContext({
      element: element(),
      view: 'Board',
      consoleErrors: Array.from({ length: 50 }, (_, i) => ({
        at: i,
        level: 'error' as const,
        message: 'z'.repeat(1000)
      })),
      logTail: Array.from({ length: 40 }, () => 'l'.repeat(400))
    })
    expect(text.length).toBeLessThanOrEqual(BUG_REPORT_CONTEXT_MAX)
  })
})

describe('redactBugReportText', () => {
  it('redacts quoted JSON secret keys the shared redactor alone would miss', () => {
    expect(redactBugReportText('{"accessToken":"s3cr3t","ok":true}')).toBe(
      '{"accessToken":"[redacted]","ok":true}'
    )
  })
})

describe('component names', () => {
  it('strips the Rollup clash suffix so packaged names match the source', () => {
    expect(normalizeComponentName('WirePicker$2')).toBe('WirePicker')
    expect(normalizeComponentName('BoardPage')).toBe('BoardPage')
  })

  it('walks the React fiber chain from the outermost component in', () => {
    function SaveButton(): null {
      return null
    }
    const memoInner = Object.assign(() => null, { displayName: 'Toolbar$1' })
    const fiber = {
      type: 'button',
      return: {
        type: SaveButton,
        return: {
          type: { $$typeof: Symbol.for('react.memo'), type: memoInner },
          return: { type: Symbol.for('react.fragment'), return: { type: function BoardPage() {} } }
        }
      }
    }
    const el = document.createElement('button')
    Object.assign(el, { __reactFiber$abc: fiber })
    expect(getReactComponentChain(el)).toEqual(['BoardPage', 'Toolbar', 'SaveButton'])
  })
})

describe('getDomPath', () => {
  it('stops at the nearest id and marks repeated siblings', () => {
    document.body.innerHTML =
      '<div id="root"><ul class="list"><li>a</li><li><span class="x">b</span></li></ul></div>'
    const span = document.querySelector('span') as HTMLElement
    expect(getDomPath(span)).toBe('div#root > ul.list > li:nth-of-type(2) > span.x')
  })
})

describe('describeAppView', () => {
  it('names the board studio or the active view', () => {
    expect(describeAppView('board', 'kanban')).toBe('Board / kanban')
    expect(describeAppView('board', null)).toBe('Board')
    expect(describeAppView('terminal', null)).toBe('Terminal')
  })
})

describe('captureElement', () => {
  it('redacts a token in the visible label, which also becomes the card title', async () => {
    const { captureElement } = await import('./bug-report-element-context')
    const el = document.createElement('div')
    el.setAttribute('aria-label', `export TOKEN ${FAKE_GITHUB}`)
    document.body.append(el)
    expect(captureElement(el).label).not.toContain(FAKE_GITHUB)
  })
})

describe('redaction edge cases from review', () => {
  it('redacts an .env-style secret in a multi-line label before collapsing it', async () => {
    const { captureElement } = await import('./bug-report-element-context')
    const el = document.createElement('pre')
    el.setAttribute('aria-label', 'config\nDB_PASSWORD=hunter2\nend')
    expect(captureElement(el).label).not.toContain('hunter2')
  })

  it('redacts a PEM block whose END marker was cut off', () => {
    const cut = `prefix -----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC`
    expect(redactBugReportText(cut)).not.toContain('MIIEv')
  })
})
