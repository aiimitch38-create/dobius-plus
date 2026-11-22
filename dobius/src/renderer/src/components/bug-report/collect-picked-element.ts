/* Turns a picked element into the report dialog's prefill: context captured
 * synchronously (before anything re-renders), then a cropped screenshot and
 * main's log tail once the pick overlay has left the screen. */
import type { BoardReportPrefill } from '@/components/board/board-chrome/BoardReportDialog'
import { pendingPng } from '@/components/board/board-chrome/board-report-dialog-model'
import { translate } from '@/i18n/i18n'
import {
  buildBugReportContext,
  captureElement,
  describeAppView,
  pickedElementName
} from '@/lib/bug-report-element-context'
import { getRecentConsoleErrors } from '@/lib/renderer-console-error-buffer'
import { useAppStore } from '@/store'
import type { BugReportCaptureResult } from '../../../../shared/bug-report-capture-types'

/** Two frames: React commits the overlay's removal, then Chromium paints it. */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  })
}

export async function collectPickedElement(element: HTMLElement): Promise<BoardReportPrefill> {
  const captured = captureElement(element)
  const consoleErrors = getRecentConsoleErrors()
  const { activeView, boardStudio } = useAppStore.getState()
  await nextPaint()
  let result: BugReportCaptureResult | null = null
  try {
    result = await window.api.bugReport.capture(captured.rect)
  } catch (error) {
    console.warn('[bug-report] capture failed; filing without a screenshot or log tail:', error)
  }
  const context = buildBugReportContext({
    element: captured,
    view: describeAppView(activeView, boardStudio),
    consoleErrors,
    logTail: result?.logTail ?? []
  })
  return {
    title: translate('board.report.pickedTitle', 'Problem with "{{name}}"', {
      name: pickedElementName(captured).slice(0, 60)
    }),
    context,
    images: result?.screenshotBase64
      ? [pendingPng('picked-element.png', result.screenshotBase64)]
      : []
  }
}
