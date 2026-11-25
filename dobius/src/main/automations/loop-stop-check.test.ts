import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ Notification: undefined }))
const runAutomationPrecheck = vi.fn(async () => ({ exitCode: 0, error: null }))
vi.mock('./precheck-runner', () => ({ runAutomationPrecheck }))

const { createLoopStopCheck } = await import('./loop-stop-check')

describe('createLoopStopCheck', () => {
  it('runs a Board room loop’s stop command in the room’s folder', async () => {
    const check = createLoopStopCheck(
      () => undefined,
      (id) => (id === 'r1' ? { folderPath: '/code/app', connectionId: null } : undefined)
    )
    await expect(check('pnpm test', 'folder:r1')).resolves.toEqual({ exitCode: 0, error: null })
    expect(runAutomationPrecheck).toHaveBeenCalledWith(
      expect.objectContaining({ target: { type: 'local', cwd: '/code/app' } })
    )
    await expect(check('pnpm test', 'folder:gone')).resolves.toEqual({
      exitCode: null,
      error: 'Loop workspace is no longer available.'
    })
  })
})
