/* Secret scrubbing for bug-report text: the shared redactor plus two rules
 * for shapes a report hits and the telemetry redactor does not need. */
import { redactString } from '../../../shared/secret-redactor'

// Why: the labeled rule needs `key: value`; JSON from a console argument
// writes `"token":"…"` and would slip through.
const QUOTED_SECRET_KEY =
  /"([\w-]*(?:api[-_]?key|token|secret|password|authorization|cookie)[\w-]*)"\s*:\s*"(?:[^"\\]|\\.)*"/gi

// Why: a capped string can cut a PEM block before its END marker, and the
// shared rule only matches complete blocks.
const UNTERMINATED_PEM = /-----BEGIN [A-Z ]+-----[\s\S]*$/

export function redactBugReportText(text: string): string {
  return redactString(text)
    .replace(QUOTED_SECRET_KEY, '"$1":"[redacted]"')
    .replace(UNTERMINATED_PEM, '[redacted:pem]')
}
