import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../storage/user-data-root', () => ({ getUserDataRoot: () => '/unused-crash-test-root' }))
vi.mock('./vertex-task-normalize', () => ({ normalizeAgentPerson: (person: unknown) => person }))
vi.mock('./vertex-dispatch-recovery', () => ({
  readReleasingOrphanedClaims: (read: () => unknown) => read(),
  stampClaimOwner: (patch: unknown) => patch
}))
import {
  createProcessCrashTask,
  setVertexTaskStorageDir,
  vertexTaskStore
} from './vertex-task-store'

let fixture: string | null = null
afterEach(() => {
  setVertexTaskStorageDir(null)
  if (fixture) {
    rmSync(fixture, { recursive: true, force: true })
  }
  fixture = null
})

describe('trusted incident first-write persistence', () => {
  it('saves provenance and incident id atomically before queueing can run', () => {
    fixture = mkdtempSync(join(tmpdir(), 'dobius-crash-test-'))
    setVertexTaskStorageDir(fixture)
    const task = createProcessCrashTask(
      {
        title: 'Renderer crash',
        type: 'bug',
        status: 'todo',
        projectId: 'dobius-plus',
        labels: ['crash-report:incident-1']
      },
      'incident-1',
      'c798d5b6'
    )
    const saved = JSON.parse(readFileSync(join(fixture, 'vertex-tasks.json'), 'utf8'))
    expect(saved).toContainEqual(
      expect.objectContaining({
        id: task.id,
        provenance: {
          channel: 'process-crash',
          at: task.createdAt,
          reportId: 'incident-1',
          projectId: 'dobius-plus',
          sourceRevision: 'c798d5b6'
        },
        resultMetadata: { crashReportId: 'incident-1' }
      })
    )
    setVertexTaskStorageDir(fixture)
    expect(vertexTaskStore.list()).toContainEqual(
      expect.objectContaining({ id: task.id, resultMetadata: { crashReportId: 'incident-1' } })
    )
  })

  it('ordinary create input cannot inject trusted provenance or incident linkage', () => {
    fixture = mkdtempSync(join(tmpdir(), 'dobius-crash-test-'))
    setVertexTaskStorageDir(fixture)
    const input = {
      title: 'Untrusted',
      provenance: { channel: 'process-crash', at: 1 },
      resultMetadata: { crashReportId: 'forged' }
    }
    const task = vertexTaskStore.create(input)
    expect(task.provenance).toBeUndefined()
    expect(task.resultMetadata).toBeUndefined()
  })
})
