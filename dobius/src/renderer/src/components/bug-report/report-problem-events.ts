/* Window events that open "Report a problem" from anywhere in the app
 * (status bar button, hotkey) without prop-drilling into the one host that
 * owns the dialog. */

export const OPEN_REPORT_PROBLEM_EVENT = 'dobius:open-report-problem'

export function requestOpenReportProblem(): void {
  window.dispatchEvent(new CustomEvent(OPEN_REPORT_PROBLEM_EVENT))
}
