// Roll call and project-scoped terminal counts for the quick hands: status
// questions main answers in milliseconds instead of a 20-40 s ADAM turn.
// What is said is built only from conductor statuses and checked names
// (conductor-speech.ts), never from terminal text.

import { isSpeakableName } from '../../shared/conductor-speech'
import type { ConductorJob } from './adam-conductor-types'
import type { QuickTerminal } from './live-voice-terminal-target'

const EVERYONE =
  '(?:everyone|everybody|everything|all (?:the |my )?(?:terminals|agents|consoles)|every (?:other )?(?:terminal|agent|console)(?: (?:within|in) (?:the|my) projects)?)'

const ROLL_CALL_PATTERNS = [
  new RegExp(`^where (?:are we|am i)(?: at)? (?:with|on) ${EVERYONE}(?: right now| now)?$`),
  new RegExp(
    `^(?:give me |what(?:'s| is) )?(?:the |a |an )?(?:status|update|rundown)(?: update)? (?:of|on|for) ${EVERYONE}(?: right now| now)?$`
  ),
  new RegExp(`^(?:update me|catch me up) on ${EVERYONE}$`),
  /^what(?:'s| is) (?:everyone|everybody) (?:doing|working on|up to)(?: right now| now)?$/,
  /^roll ?call$/
]

/** "where are we at with everyone", "status of all terminals", "roll call". */
export function isRollCall(text: string): boolean {
  return ROLL_CALL_PATTERNS.some((pattern) => pattern.test(text))
}

const SAID_STATUS: Record<ConductorJob['status'], string> = {
  working: 'is working',
  sent: 'has its task but has not started',
  'needs-carson': 'is waiting for you'
}

// ponytail: names the first 6 jobs; a longer list is counted, not read.
const MAX_SAID = 6

/** One spoken line per tracked job, waiting-for-you first; untracked terminals are counted. */
export function rollCallAnswer(
  jobs: readonly ConductorJob[],
  openTerminals: number | null
): string {
  const order: ConductorJob['status'][] = ['needs-carson', 'working', 'sent']
  const sorted = [...jobs].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status))
  const said = sorted
    .slice(0, MAX_SAID)
    .map(
      (job) => `${isSpeakableName(job.name) ? job.name : 'a terminal'} ${SAID_STATUS[job.status]}`
    )
  const open =
    openTerminals === null
      ? ''
      : ` ${openTerminals === 1 ? 'One terminal is' : `${openTerminals} terminals are`} open.`
  if (said.length === 0) {
    return `I'm not tracking any work right now.${open}`
  }
  const more = sorted.length > said.length ? `, and ${sorted.length - said.length} more` : ''
  const waiting = jobs.filter((job) => job.status === 'needs-carson').length
  const lead = waiting > 0 ? `${waiting === 1 ? 'One needs' : `${waiting} need`} you. ` : ''
  return `${lead}${said.join(', ')}${more}.${open}`
}

const PROJECT_LIST =
  /^how many (?:terminals|terminal tabs|consoles) (?:are|do i have|have i got|do we have)(?: open)? (?:on|in|for) (?:the )?(.+?)(?: project| folder)?(?: right now| now)?$/

/** "how many terminals do I have open on Epoxy" → "epoxy"; null when not that question. */
export function projectListTarget(text: string): string | null {
  const project = PROJECT_LIST.exec(text)?.[1]?.trim()
  return project && project.length >= 2 ? project : null
}

const words = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/**
 * Terminals in the spoken project: the folder name exactly, ignoring case and
 * dashes, or the folder name starting with the spoken words ("epoxy" for
 * "epoxy-it-right"). Why not a substring: "shop" must not count "photoshop".
 */
export function terminalsInProject(
  terminals: readonly QuickTerminal[],
  spoken: string
): QuickTerminal[] {
  const want = words(spoken)
  if (want.length < 2) {
    return []
  }
  const exact = terminals.filter((terminal) => terminal.project && words(terminal.project) === want)
  if (exact.length > 0) {
    return exact
  }
  const prefixed = terminals.filter(
    (terminal) => terminal.project && words(terminal.project).startsWith(`${want} `)
  )
  // Why one folder only: two folders starting the same way is ADAM's to sort out.
  return new Set(prefixed.map((terminal) => terminal.project)).size === 1 ? prefixed : []
}
