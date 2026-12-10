import {
  formatCrashReportText,
  isCrashReportReason,
  type CrashReportRecord
} from '../../shared/crash-reporting'
import type { VertexTask, VertexTaskInput } from '../../shared/vertex-task-types'

export type CrashInvestigationDeps = {
  enabled: () => boolean
  projectId: () => string | null
  list: () => VertexTask[]
  create: (input: VertexTaskInput, reportId: string, sourceRevision: string) => VertexTask
  queue: (task: VertexTask) => boolean
}

export type CrashInvestigationResult =
  | 'queued'
  | 'existing'
  | 'disabled'
  | 'unrouted'
  | 'ignored'
  | 'unavailable'
  | 'conflict'
  | 'baseline-unavailable'

/** Bridges persisted native crashes into the existing bounded bug-fix queue. */
export function createCrashInvestigation(deps: CrashInvestigationDeps) {
  return (report: CrashReportRecord): CrashInvestigationResult => {
    if (report.source !== 'renderer' || !isCrashReportReason(report.reason)) {
      return 'ignored'
    }
    if (!deps.enabled()) {
      return 'disabled'
    }
    const sourceRevision = report.details.buildSourceRevision
    if (typeof sourceRevision !== 'string' || !/^[a-f0-9]{7,40}$/.test(sourceRevision)) {
      return 'baseline-unavailable'
    }
    const projectId = deps.projectId()
    if (!projectId) {
      return 'unrouted'
    }
    const marker = `crash-report:${report.id}`
    // Why: main stamps identity in the first write, before launch. A renamed
    // label must neither duplicate an investigation nor authenticate an unrelated card.
    const matches = deps
      .list()
      .filter(
        (task) =>
          task.labels?.includes(marker) ||
          (task.provenance?.channel === 'process-crash' && task.provenance.reportId === report.id)
      )
    if (matches.length > 1) {
      return 'conflict'
    }
    const existing = matches[0]
    const description = formatCrashReportText(report)
    if (
      existing &&
      (existing.provenance?.channel !== 'process-crash' ||
        existing.provenance.reportId !== report.id ||
        existing.provenance.projectId !== projectId ||
        existing.provenance.sourceRevision !== sourceRevision ||
        existing.resultMetadata?.crashReportId !== report.id ||
        existing.projectId !== projectId ||
        existing.type !== 'bug' ||
        existing.description !== description)
    ) {
      return 'conflict'
    }
    if (existing?.autoFix || (existing && existing.status !== 'todo')) {
      return 'existing'
    }
    const task =
      existing ??
      deps.create(
        {
          title: `Investigate renderer crash: ${report.reason} (${report.exitCode ?? 'unknown'})`,
          description,
          type: 'bug',
          status: 'todo',
          priority: 'high',
          destination: 'system',
          projectId,
          labels: ['bug', 'crash-incident', marker],
          createdBy: 'Dobius crash detection'
        },
        report.id,
        sourceRevision
      )
    return deps.queue(task) ? 'queued' : 'unavailable'
  }
}

let investigate: ReturnType<typeof createCrashInvestigation> | null = null

export function configureCrashInvestigation(deps: CrashInvestigationDeps | null): void {
  investigate = deps ? createCrashInvestigation(deps) : null
}

export function onProcessCrashReport(report: CrashReportRecord): CrashInvestigationResult {
  try {
    return investigate?.(report) ?? 'unavailable'
  } catch (error) {
    console.error('[crash-investigation] could not queue persisted incident:', error)
    return 'unavailable'
  }
}
