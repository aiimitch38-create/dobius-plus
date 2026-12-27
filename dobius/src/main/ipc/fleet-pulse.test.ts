import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
  ipcMain: { handle: vi.fn() }
}))

describe('fleet pulse IPC', () => {
  it('starts watching when the live directory has not been created yet', async () => {
    const projectsRoot = mkdtempSync(path.join(tmpdir(), 'fleet-pulse-ipc-'))
    const previousRoot = process.env.DOBIUS_PROJECTS_ROOT
    try {
      process.env.DOBIUS_PROJECTS_ROOT = projectsRoot
      vi.resetModules()
      const { readFleetPulse } = await import('./fleet-pulse')

      expect(readFleetPulse()).toBeNull()
      expect(existsSync(path.join(projectsRoot, '_ops', 'live'))).toBe(true)
    } finally {
      if (previousRoot === undefined) {
        delete process.env.DOBIUS_PROJECTS_ROOT
      } else {
        process.env.DOBIUS_PROJECTS_ROOT = previousRoot
      }
      rmSync(projectsRoot, { recursive: true, force: true })
    }
  })
})
