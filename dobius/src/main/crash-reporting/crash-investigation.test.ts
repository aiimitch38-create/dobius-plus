import { describe, expect, it, vi } from 'vitest'
import type { CrashReportRecord } from '../../shared/crash-reporting'
import type { VertexTask, VertexTaskInput, VertexTaskPatch } from '../../shared/vertex-task-types'
import { createCrashInvestigation } from './crash-investigation'
import { createBugAutoFix } from '../vertex/bug-autofix'

const report = (id = 'incident-1'): CrashReportRecord => ({
  id,
  createdAt: '2026-12-10T04:54:12.475Z',
  source: 'renderer',
  processType: 'renderer',
  reason: 'crashed',
  exitCode: 5,
  status: 'pending',
  appVersion: '2.4.8',
  platform: 'darwin',
  osRelease: '25.5.0',
  arch: 'arm64',
  electronVersion: '42.4.1',
  chromeVersion: '148.0.7778.265',
  details: { buildSourceRevision: 'c798d5b6' }
})

function harness() {
  const tasks: VertexTask[] = []
  const flags = { enabled: true, projectId: 'dobius-plus' as string | null, paused: false }
  const queue = vi.fn(() => true)
  const create = vi.fn((input: VertexTaskInput, reportId: string, sourceRevision: string) => {
    const task = {
      ...input,
      id: `task-${tasks.length}`,
      createdAt: 1,
      updatedAt: 1,
      provenance: {
        channel: 'process-crash',
        at: 1,
        reportId,
        projectId: input.projectId,
        sourceRevision
      },
      resultMetadata: { crashReportId: reportId }
    } as VertexTask
    tasks.push(task)
    return task
  })
  const update = vi.fn((id: string, patch: VertexTaskPatch) => {
    const task = tasks.find((t) => t.id === id)
    return task ? Object.assign(task, patch) : null
  })
  const deps = {
    enabled: () => flags.enabled,
    projectId: () => flags.projectId,
    list: () => tasks,
    create,
    update,
    queue
  }
  return { tasks, flags, deps, queue, create, update }
}

describe('process crash to existing investigation queue', () => {
  it('persists a visible bug card before queueing it, deduplicating across bridge instances', () => {
    const h = harness()
    expect(createCrashInvestigation(h.deps)(report())).toBe('queued')
    expect(h.tasks).toHaveLength(1)
    expect(h.queue).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'bug',
        projectId: 'dobius-plus',
        provenance: expect.objectContaining({ channel: 'process-crash' })
      })
    )
    expect(h.tasks[0].description).toContain('incident-1')
    h.tasks[0].autoFix = { status: 'queued', queuedAt: 1, updatedAt: 1 }
    expect(createCrashInvestigation(h.deps)(report())).toBe('existing')
    expect(h.create).toHaveBeenCalledTimes(1)
    expect(h.queue).toHaveBeenCalledTimes(1)
  })

  it('recovers the same card after interruption between trusted creation and durable queueing', () => {
    const h = harness()
    h.queue.mockReturnValueOnce(false)
    expect(createCrashInvestigation(h.deps)(report())).toBe('unavailable')
    expect(h.queue).toHaveBeenCalledTimes(1)
    expect(createCrashInvestigation(h.deps)(report())).toBe('queued')
    expect(h.tasks).toHaveLength(1)
    expect(h.queue).toHaveBeenCalledTimes(2)
  })

  it('refuses ambiguous project routing and opt-out without creating or launching work', () => {
    const h = harness()
    h.flags.projectId = null
    expect(createCrashInvestigation(h.deps)(report())).toBe('unrouted')
    h.flags.enabled = false
    expect(createCrashInvestigation(h.deps)(report())).toBe('disabled')
    expect(h.create).not.toHaveBeenCalled()
    expect(h.queue).not.toHaveBeenCalled()
  })

  it('never promotes a copied incident label into trusted launch authority', () => {
    const h = harness()
    h.tasks.push({
      id: 'forged',
      labels: ['crash-report:incident-1'],
      projectId: 'customer-project',
      description: 'Unrelated customer task',
      type: 'bug',
      status: 'todo'
    } as VertexTask)
    expect(createCrashInvestigation(h.deps)(report())).toBe('conflict')
    expect(h.queue).not.toHaveBeenCalled()
    expect(h.tasks[0].provenance).toBeUndefined()
    expect(h.create).not.toHaveBeenCalled()
  })

  it('refuses a trusted incident whose project or report was edited while waiting', () => {
    const h = harness()
    h.queue.mockReturnValueOnce(false)
    createCrashInvestigation(h.deps)(report())
    h.tasks[0].projectId = 'customer-project'
    expect(createCrashInvestigation(h.deps)(report())).toBe('conflict')
    expect(h.queue).toHaveBeenCalledTimes(1)
  })

  it('does not duplicate an incident when its display label is changed', () => {
    const h = harness()
    const bridge = createCrashInvestigation(h.deps)
    bridge(report())
    h.tasks[0].autoFix = { status: 'queued', queuedAt: 1, updatedAt: 1 }
    h.tasks[0].labels = ['renamed']
    expect(bridge(report())).toBe('existing')
    expect(h.create).toHaveBeenCalledTimes(1)
  })

  it('does not investigate legacy reports against a guessed current source branch', () => {
    const h = harness()
    const legacy = report()
    legacy.details = {}
    expect(createCrashInvestigation(h.deps)(legacy)).toBe('baseline-unavailable')
    expect(h.queue).not.toHaveBeenCalled()
  })

  it('refuses a queued incident moved to another project before the existing pump runs', async () => {
    const h = harness()
    const createWorktree = vi.fn(async () => ({ worktreeId: 'wrong' }))
    const findRepos = vi.fn(() => [{ id: 'customer', name: 'Customer', path: '/customer' }])
    const engine = createBugAutoFix({
      listTasks: () => h.tasks,
      updateTask: h.update,
      isEnabled: () => true,
      admission: () => ({ allowed: true }),
      findRepos,
      createWorktree,
      isWorktreeLive: async () => true,
      findWorktree: async () => null,
      agentName: () => 'claude'
    })
    createCrashInvestigation({ ...h.deps, queue: (task) => engine.queue(task) })(report())
    h.tasks[0].projectId = 'customer-project'
    await engine.pump()
    expect(findRepos).not.toHaveBeenCalled()
    expect(createWorktree).not.toHaveBeenCalled()
    expect(h.tasks[0].autoFix?.status).toBe('skipped')
    engine.dispose()
  })

  it('ignores child lifecycle noise and preserves crash report status', () => {
    const h = harness()
    const r = report()
    r.source = 'child'
    expect(createCrashInvestigation(h.deps)(r)).toBe('ignored')
    expect(h.create).not.toHaveBeenCalled()
    r.source = 'renderer'
    createCrashInvestigation(h.deps)(r)
    expect(r.status).toBe('pending')
  })

  it('reuses existing Pause crew, restricted-worktree dispatch and incident dedupe', async () => {
    const h = harness()
    const createWorktree = vi.fn(async (_request: { prompt: string }) => ({
      worktreeId: 'repo::/incident-workspace'
    }))
    const engine = createBugAutoFix({
      listTasks: () => h.tasks,
      updateTask: h.update,
      isEnabled: () => true,
      admission: () =>
        h.flags.paused
          ? { allowed: false, reason: 'paused', message: 'Paused' }
          : { allowed: true },
      findRepos: () => [{ id: 'repo', name: 'Dobius', path: '/repo' }],
      createWorktree,
      isWorktreeLive: async () => true,
      findWorktree: async () => null,
      agentName: () => 'claude'
    })
    const bridge = createCrashInvestigation({ ...h.deps, queue: (task) => engine.queue(task) })
    h.flags.paused = true
    bridge(report())
    await engine.pump()
    expect(createWorktree).not.toHaveBeenCalled()
    h.flags.paused = false
    await engine.pump()
    await engine.pump()
    bridge(report())
    expect(createWorktree).toHaveBeenCalledTimes(1)
    expect(createWorktree.mock.calls[0][0]).toEqual(
      expect.objectContaining({ baseRevision: 'c798d5b6' })
    )
    expect(createWorktree.mock.calls[0][0].prompt).toContain('independent review')
    expect(createWorktree.mock.calls[0][0].prompt).toContain('ADAM')
    expect(createWorktree.mock.calls[0][0].prompt).toContain('Never install anything')
    engine.dispose()
  })
})
