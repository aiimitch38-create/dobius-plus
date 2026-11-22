/* Window events that open "Report a problem" from anywhere in the app
 * (status bar button, hotkey) without prop-drilling into the one host that
 * owns the dialog. */

export const OPEN_REPORT_PROBLEM_EVENT = 'dobius:open-report-problem'
export const START_BUG_PICK_EVENT = 'dobius:start-bug-pick'

export function requestOpenReportProblem(): void {
  window.dispatchEvent(new CustomEvent(OPEN_REPORT_PROBLEM_EVENT))
}

export function requestBugPick(): void {
  window.dispatchEvent(new CustomEvent(START_BUG_PICK_EVENT))
}
