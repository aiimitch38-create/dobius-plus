import { describe, expect, it, vi } from 'vitest'
import type { Automation, AutomationRun } from '../../shared/automations-types'
import type { AutomationLoopScope } from '../../shared/automation-loop-types'
import type { Repo, ProjectHostSetup } from '../../shared/types'
import { newLoopState } from '../../shared/automation-loops'
vi.mock('../runtime/orchestration/groups', () => ({ setCustomGroupResolver: vi.fn() }))
vi.mock('../agents/execution-gate', () => ({ checkExecutionAdmission: () => ({ allowed: true }) }))
vi.mock('./loop-goal-judge', () => ({ createClaudeGoalJudge: () => vi.fn() }))
vi.mock('./precheck-runner', () => ({
  runAutomationPrecheck: vi.fn(async () => ({ exitCode: 1, error: null }))
}))
vi.mock('electron', () => ({ Notification: undefined }))
import { LoopRunner } from './loop-runner'
import { LoopStopChecks, createLoopStopCheck } from './loop-stop-check'
import { runAutomationPrecheck } from './precheck-runner'

function setup(scope: AutomationLoopScope) {
  const repos = ['a', 'b', 'ssh', 'other'].map((id) => ({
    id,
    path: `/${id}`,
    displayName: id,
    addedAt: 1,
    ...(id === 'ssh' ? { connectionId: 'server' } : {})
  })) as Repo[]
  const workspaces = repos.map((repo) => `${repo.id}::/repo`)
  const boards = Object.fromEntries(
    workspaces.map((id, i) => [
      id,
      {
        cards: [{ id, kind: 'console', tabId: repos[i].id }],
        groups: []
      }
    ])
  )
  const setups = repos.map((repo) => ({
    repoId: repo.id,
    projectId: repo.id === 'other' ? 'other' : 'p',
    hostId: repo.connectionId ? 'ssh:server' : 'local'
  })) as ProjectHostSetup[]
  let automation = {
    id: 'loop',
    name: 'Scoped',
    enabled: true,
    prompt: 'Check status',
    createdAt: 0,
    loop: {
      worktreeId: '',
      scope,
      trigger: { kind: 'schedule', everyMs: 60_000, target: { type: 'board' } },
      state: newLoopState(),
      background: true
    }
  } as Automation
  const store = {
    getUI: () => ({ boardsByWorktree: boards }),
    getRepos: () => repos,
    getProjectHostSetups: () => setups,
    getRepo: (id: string) => repos.find((repo) => repo.id === id),
    listAutomations: () => [automation],
    updateAutomation: (_id: string, updates: Partial<Automation>) =>
      (automation = { ...automation, ...updates }),
    createAutomationRun: () => ({ id: 'run' }),
    updateAutomationRun: vi.fn((run: Partial<AutomationRun> & { runId: string }) => run)
  }
  const deliver = vi.fn(async (_tabId: string, _instruction: string) => 'sent' as const)
  const read = vi.fn(async (_id: string, cursor: string | null) => ({
    cursor: '1',
    lines: cursor ? ['FAILED'] : []
  }))
  let working = false
  const stopCheck = vi.fn(async () => ({ exitCode: 1, error: null }))
  const runner = new LoopRunner(
    store as unknown as ConstructorParameters<typeof LoopRunner>[0],
    { deliver, read, agentWorking: async () => working },
    vi.fn(),
    { stopCheck }
  )
  return {
    runner,
    deliver,
    read,
    store,
    boards,
    workspaces,
    stopCheck,
    loop: () => automation,
    working: (value: boolean) => {
      working = value
    }
  }
}

describe('runner enforces saved execution scope', () => {
  it('delivers a project loop only to that project and saved host', async () => {
    const s = setup({ type: 'project', projectId: 'p', hostId: 'local' })
    await s.runner.tick(60_000)
    expect(s.deliver.mock.calls.map(([id]) => id)).toEqual(['a', 'b'])
    expect(s.loop().loop?.scope).toEqual({ type: 'project', projectId: 'p', hostId: 'local' })
  })
  it('delivers explicit global loops across local/SSH without an implicit context', async () => {
    const s = setup({ type: 'all-consoles' })
    await s.runner.tick(60_000)
    expect(s.deliver.mock.calls.map(([id]) => id)).toEqual(['a', 'b', 'ssh', 'other'])
    expect(s.store.updateAutomationRun).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: null })
    )
  })
  it('resolves newly opened consoles and skips removed ones on the next fire', async () => {
    const s = setup({ type: 'all-consoles' })
    await s.runner.tick(60_000)
    s.boards[s.workspaces[0]].cards = [{ id: 'replacement', kind: 'console', tabId: 'replacement' }]
    s.deliver.mockClear()
    await s.runner.tick(120_000)
    expect(s.deliver.mock.calls.map(([id]) => id)).toEqual(['replacement', 'b', 'ssh', 'other'])
  })
  it('rechecks membership between asynchronous deliveries', async () => {
    const s = setup({ type: 'project', projectId: 'p', hostId: 'local' })
    s.deliver.mockImplementationOnce(async () => {
      s.boards[s.workspaces[1]].cards = []
      return 'sent'
    })
    await s.runner.tick(60_000)
    expect(s.deliver.mock.calls.map(([id]) => id)).toEqual(['a'])
  })
  it('runs a scoped stop command only in an explicitly chosen in-scope workspace', async () => {
    const s = setup({ type: 'project', projectId: 'p', hostId: 'local' })
    s.store.updateAutomation('loop', {
      loop: {
        ...s.loop().loop!,
        contextWorktreeId: s.workspaces[1],
        stopCommand: 'pwd',
        state: { ...newLoopState(), stopCheckSince: 1 }
      }
    })
    await s.runner.tick(60_000)
    expect(s.stopCheck).toHaveBeenCalledWith('pwd', s.workspaces[1])
    expect(s.deliver).not.toHaveBeenCalled()
  })
  it('refuses missing or cross-host stop context without running commands or delivering', async () => {
    const s = setup({ type: 'project', projectId: 'p', hostId: 'local' })
    for (const contextWorktreeId of [undefined, s.workspaces[2]]) {
      s.store.updateAutomation('loop', {
        loop: { ...s.loop().loop!, contextWorktreeId, stopCommand: 'pwd' }
      })
      await s.runner.tick(60_000)
      expect(await s.runner.fireFromRequest(s.loop(), 60_000)).toBeNull()
    }
    expect(s.stopCheck).not.toHaveBeenCalled()
    expect(s.deliver).not.toHaveBeenCalled()
  })
  it('samples scoped idle once in main even when a member board is visible', async () => {
    const s = setup({ type: 'all-consoles' })
    s.store.updateAutomation('loop', {
      loop: {
        ...s.loop().loop!,
        background: false,
        trigger: { kind: 'on-idle', target: { type: 'board' }, debounceMs: 1000 }
      }
    })
    s.runner.setBoardVisible(s.workspaces[0], 'window', true, 0)
    s.working(true)
    await s.runner.tick(1000)
    s.working(false)
    await s.runner.tick(2000)
    await s.runner.tick(3000)
    expect(s.deliver).toHaveBeenCalledTimes(4)
    await s.runner.tick(4000)
    expect(s.deliver).toHaveBeenCalledTimes(4)
  })
  it('uses the explicit SSH worktree context, including a prefixed workspace key', async () => {
    const check = createLoopStopCheck((id) =>
      id === 'ssh' ? ({ id, connectionId: 'server' } as Repo) : undefined
    )
    await check('pwd', 'worktree:ssh::/same/path')
    expect(runAutomationPrecheck).toHaveBeenLastCalledWith(
      expect.objectContaining({
        target: { type: 'ssh', cwd: '/same/path', connectionId: 'server' }
      })
    )
  })
  it('only nudges the matching console inside a selected project', async () => {
    const s = setup({ type: 'project', projectId: 'p', hostId: 'local' })
    s.store.updateAutomation('loop', {
      loop: {
        ...s.loop().loop!,
        trigger: {
          kind: 'on-output-match',
          target: { type: 'board' },
          pattern: 'FAILED',
          cooldownMs: 5000
        }
      }
    })
    s.read.mockImplementation(async (id, cursor) => ({
      cursor: '2',
      lines: cursor && id === 'b' ? ['FAILED'] : []
    }))
    await s.runner.tick(60_000)
    expect(s.deliver).not.toHaveBeenCalled()
    await s.runner.tick(65_000)
    expect(s.deliver.mock.calls.map(([id]) => id)).toEqual(['b'])
    expect(s.read.mock.calls.map(([id]) => id)).not.toContain('ssh')
    expect(s.read.mock.calls.map(([id]) => id)).not.toContain('other')
  })
  it('retains group-inherited SSH ownership for a room stop check', async () => {
    const s = setup({ type: 'all-consoles' })
    s.boards['folder:room'] = { cards: [], groups: [] }
    const store = {
      ...s.store,
      getFolderWorkspace: () => ({
        id: 'room',
        folderPath: '/remote/room',
        projectGroupId: 'group'
      }),
      getFolderWorkspaces: () => [
        { id: 'room', folderPath: '/remote/room', projectGroupId: 'group' }
      ],
      getProjectGroups: () => [{ id: 'group', connectionId: 'server' }]
    }
    const checks = new LoopStopChecks(
      store as unknown as ConstructorParameters<typeof LoopStopChecks>[0],
      {}
    )
    const scoped = {
      ...s.loop().loop!,
      contextWorktreeId: 'folder:room',
      stopCommand: 'pwd',
      state: { ...newLoopState(), stopCheckSince: 1 }
    }
    await checks.tick(s.loop(), scoped, 60_000, null)
    expect(runAutomationPrecheck).toHaveBeenLastCalledWith(
      expect.objectContaining({
        target: { type: 'ssh', cwd: '/remote/room', connectionId: 'server' }
      })
    )
  })
})
