import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ BrowserWindow: {}, ipcMain: {} }))
vi.mock('../observability', () => ({ getTraceFilePath: () => '/nonexistent' }))
vi.mock('../window/renderer-window-registry', () => ({
  isRegisteredRendererWebContents: () => true
}))

import { CAPTURE_MARGIN_PX, readRedactedLogTail, toCaptureRect } from './bug-report'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function logFile(content: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'bug-report-'))
  dirs.push(dir)
  const file = join(dir, 'main.trace.ndjson')
  writeFileSync(file, content)
  return file
}

describe('readRedactedLogTail', () => {
  it('returns the last lines with tokens removed', () => {
    const token = `ghp_${'c'.repeat(36)}`
    const file = logFile(`line one\nline two uses ${token}\n\napi_key=topsecret\n`)
    const tail = readRedactedLogTail(file)
    expect(tail).toHaveLength(3)
    expect(tail.join('\n')).not.toContain(token)
    expect(tail.join('\n')).not.toContain('topsecret')
    expect(tail[0]).toBe('line one')
  })

  it('reads only the last bytes and drops the cut first line', () => {
    const file = logFile(`${'a'.repeat(100)}\nkeep-1\nkeep-2\n`)
    expect(readRedactedLogTail(file, 16)).toEqual(['keep-1', 'keep-2'])
  })

  it('caps the number of lines and is empty for a missing file', () => {
    const file = logFile(Array.from({ length: 100 }, (_, i) => `l${i}`).join('\n'))
    const tail = readRedactedLogTail(file, 32 * 1024, 40)
    expect(tail).toHaveLength(40)
    expect(tail[39]).toBe('l99')
    expect(readRedactedLogTail(join(tmpdir(), 'no-such-dobius-log.ndjson'))).toEqual([])
  })
})

describe('toCaptureRect', () => {
  const page = { width: 1000, height: 800 }

  it('adds the margin, scales by zoom and clamps to the page', () => {
    expect(toCaptureRect({ x: 100, y: 100, width: 50, height: 20 }, 1, page)).toEqual({
      x: 100 - CAPTURE_MARGIN_PX,
      y: 100 - CAPTURE_MARGIN_PX,
      width: 50 + 2 * CAPTURE_MARGIN_PX,
      height: 20 + 2 * CAPTURE_MARGIN_PX
    })
    expect(toCaptureRect({ x: 100, y: 100, width: 50, height: 20 }, 2, page)).toEqual({
      x: 168,
      y: 168,
      width: 164,
      height: 104
    })
    expect(toCaptureRect({ x: 0, y: 790, width: 2000, height: 50 }, 1, page)).toEqual({
      x: 0,
      y: 790 - CAPTURE_MARGIN_PX,
      width: 1000,
      height: 10 + CAPTURE_MARGIN_PX
    })
  })

  it('refuses malformed or empty rects', () => {
    expect(toCaptureRect(null, 1, page)).toBeNull()
    expect(toCaptureRect({ x: 'a', y: 0, width: 1, height: 1 }, 1, page)).toBeNull()
    expect(toCaptureRect({ x: 0, y: 0, width: 0, height: 10 }, 1, page)).toBeNull()
    expect(toCaptureRect({ x: 5000, y: 5000, width: 10, height: 10 }, 1, page)).toBeNull()
  })
})
