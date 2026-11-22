/* The bug-report capture IPC (bugReport:capture): main crops the picked
 * element out of the window and reads its own log tail, redacted. */

/** In CSS pixels of the calling window, as getBoundingClientRect reports. */
export type BugReportCaptureRect = {
  x: number
  y: number
  width: number
  height: number
}

export type BugReportCaptureResult = {
  /** PNG of the element plus a small margin, or null when it could not be taken. */
  screenshotBase64: string | null
  /** The last lines of main's trace log, each redacted; empty when there is none. */
  logTail: string[]
}
