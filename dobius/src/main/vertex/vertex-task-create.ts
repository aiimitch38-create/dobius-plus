import type { VertexTask, VertexTaskInput, VertexTaskStatus } from '../../shared/vertex-task-types'

type CreateDeps = {
  readAll: () => VertexTask[]
  normalize: (input: VertexTaskInput) => VertexTask
  columnOf: (tasks: VertexTask[], status: VertexTaskStatus) => VertexTask[]
  persist: (tasks: VertexTask[]) => void
  orderGap: number
}

export function createStoredVertexTask(
  input: VertexTaskInput,
  deps: CreateDeps,
  crash?: { reportId: string; sourceRevision: string }
): VertexTask {
  if (!input.title?.trim()) {
    throw new Error('A task needs a title')
  }
  const tasks = [...deps.readAll()]
  const task = deps.normalize(input)
  if (crash) {
    // Why: incident identity and provenance must be durable in the first write;
    // a copied label on an agent/CLI card must never gain launch authority.
    task.provenance = {
      channel: 'process-crash',
      at: task.createdAt,
      reportId: crash.reportId,
      projectId: task.projectId ?? '',
      sourceRevision: crash.sourceRevision
    }
    task.resultMetadata = { crashReportId: crash.reportId }
  }
  const column = deps.columnOf(tasks, task.status)
  const last = column.at(-1)
  task.order = (last?.order ?? 0) + deps.orderGap
  tasks.push(task)
  if (task.parentTaskId) {
    const parent = tasks.find((t) => t.id === task.parentTaskId)
    if (parent && !parent.childTaskIds.includes(task.id)) {
      parent.childTaskIds.push(task.id)
      parent.updatedAt = task.updatedAt
    }
  }
  deps.persist(tasks)
  return task
}
