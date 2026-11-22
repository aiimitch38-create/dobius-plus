/* bugReport:capture — evidence for a picked element. It only reads: a crop
 * of the caller's own window and the tail of main's trace log, redacted.
 * Filing the card stays on vertexTasks:create, the one path bug auto-fix
 * reads (with its Pause crew gate, slot cap and restricted profile). */

import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'

import { getTraceFilePath } from '../observability'
import { redactString } from '../../shared/secret-redactor'
import type {
  BugReportCaptureRect,
  BugReportCaptureResult
} from '../../shared/bug-report-capture-types'
import { VERTEX_TASK_ATTACHMENT_MAX_BYTES } from '../../shared/vertex-task-types'
import { isRegisteredRendererWebContents } from '../window/renderer-window-registry'

export const LOG_TAIL_MAX_BYTES = 32 * 1024
export const LOG_TAIL_MAX_LINES = 40
const LOG_LINE_MAX_CHARS = 400
/** Room around the element so the crop shows where it sits. */
export const CAPTURE_MARGIN_PX = 16

// Why: copied from runtime.ts; only the top frame of a registered app window
// may ask for pixels of that window or main's log.
function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const sender = event.sender
  if (typeof sender?.isDestroyed !== 'function' || sender.isDestroyed()) {
    return false
  }
  if (!isRegisteredRendererWebContents(sender)) {
    return false
  }
  const frame = event.senderFrame
  return frame != null && frame.parent === null
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** CSS-pixel rect (plus margin) -> whole DIP rect inside the page, or null. */
export function toCaptureRect(
  rect: unknown,
  zoomFactor: number,
  page: { width: number; height: number }
): BugReportCaptureRect | null {
  if (!rect || typeof rect !== 'object') {
    return null
  }
  const { x, y, width, height } = rect as Record<string, unknown>
  if (
    !isFiniteNumber(x) ||
    !isFiniteNumber(y) ||
    !isFiniteNumber(width) ||
    !isFiniteNumber(height)
  ) {
    return null
  }
  if (width <= 0 || height <= 0) {
    return null
  }
  const zoom = isFiniteNumber(zoomFactor) && zoomFactor > 0 ? zoomFactor : 1
  const left = Math.max(0, Math.floor((x - CAPTURE_MARGIN_PX) * zoom))
  const top = Math.max(0, Math.floor((y - CAPTURE_MARGIN_PX) * zoom))
  const right = Math.min(page.width, Math.ceil((x + width + CAPTURE_MARGIN_PX) * zoom))
  const bottom = Math.min(page.height, Math.ceil((y + height + CAPTURE_MARGIN_PX) * zoom))
  if (right - left < 1 || bottom - top < 1) {
    return null
  }
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/** The last lines of a log file, read from its last bytes only, each redacted. */
export function readRedactedLogTail(
  filePath: string,
  maxBytes = LOG_TAIL_MAX_BYTES,
  maxLines = LOG_TAIL_MAX_LINES
): string[] {
  let fd: number | null = null
  try {
    fd = openSync(filePath, 'r')
    const size = fstatSync(fd).size
    const length = Math.min(size, maxBytes)
    if (length === 0) {
      return []
    }
    const buffer = Buffer.alloc(length)
    readSync(fd, buffer, 0, length, size - length)
    let lines = buffer.toString('utf8').split('\n')
    // Why drop the first: reading from the middle of the file cuts it.
    if (size > length) {
      lines = lines.slice(1)
    }
    return lines
      .filter((line) => line.trim().length > 0)
      .slice(-maxLines)
      .map((line) => redactString(line).slice(0, LOG_LINE_MAX_CHARS))
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      console.warn('[bug-report] could not read the log tail:', error)
    }
    return []
  } finally {
    if (fd !== null) {
      closeSync(fd)
    }
  }
}

async function captureCrop(event: IpcMainInvokeEvent, rect: unknown): Promise<string | null> {
  const window = BrowserWindow.fromWebContents(event.sender)
  if (!window || window.isDestroyed()) {
    return null
  }
  const [width, height] = window.getContentSize()
  const crop = toCaptureRect(rect, event.sender.getZoomFactor(), { width, height })
  if (!crop) {
    return null
  }
  try {
    const image = await window.webContents.capturePage(crop)
    if (image.isEmpty()) {
      return null
    }
    const png = image.toPNG()
    return png.length > VERTEX_TASK_ATTACHMENT_MAX_BYTES ? null : png.toString('base64')
  } catch (error) {
    console.warn('[bug-report] element capture failed:', error)
    return null
  }
}

export function registerBugReportHandlers(): void {
  ipcMain.removeHandler('bugReport:capture')
  ipcMain.handle(
    'bugReport:capture',
    async (event, args: { rect?: unknown } | undefined): Promise<BugReportCaptureResult | null> => {
      if (!isTrustedSender(event)) {
        console.warn('[bug-report] capture refused: not a first-party app window')
        return null
      }
      const screenshotBase64 = await captureCrop(event, args?.rect)
      return { screenshotBase64, logTail: readRedactedLogTail(getTraceFilePath()) }
    }
  )
}
