import { describe, expect, it } from 'vitest'
import { normalizeAutomationLoop, newLoopState } from '../../shared/automation-loops'
import type { AutomationLoop } from '../../shared/automations-types'
import { loopTabIdsFromBoards } from './board-group-members'
import { describeLoopWorkspaces } from '../../shared/automation-loop-workspaces'
import type { FolderWorkspace, ProjectGroup, ProjectHostSetup, Repo } from '../../shared/types'

const boards = {
  a: { cards: [{ kind: 'console', tabId: 'a' }], groups: [] },
  b: { cards: [{ kind: 'console', tabId: 'b' }], groups: [] },
  remote: { cards: [{ kind: 'console', tabId: 'remote' }], groups: [] }
}
const workspaces = [
  { worktreeId: 'a', projectId: 'p', hostId: 'local' },
  { worktreeId: 'b', projectId: 'p', hostId: 'local' },
  { worktreeId: 'remote', projectId: 'p', hostId: 'ssh:server' }
]
const loop = (scope?: object): AutomationLoop =>
  ({
    worktreeId: scope ? '' : 'a',
    ...(scope ? { scope } : {}),
    trigger: { kind: 'schedule', target: { type: 'board' }, everyMs: 60_000 },
    state: newLoopState()
  }) as AutomationLoop

describe('explicit Loops execution scope', () => {
  it('keeps absent scope restricted to the original workspace', () => {
    expect(loopTabIdsFromBoards(boards, loop())).toEqual(['a'])
    expect(normalizeAutomationLoop(loop())?.worktreeId).toBe('a')
  })
  it('persists global scope without a current workspace binding', () => {
    const saved = normalizeAutomationLoop(
      JSON.parse(JSON.stringify(loop({ type: 'all-consoles' })))
    )
    expect(saved).toMatchObject({ worktreeId: '', scope: { type: 'all-consoles' } })
  })
  it('resolves explicit all consoles across boards', () => {
    expect(loopTabIdsFromBoards(boards, loop({ type: 'all-consoles' }), workspaces)).toEqual([
      'a',
      'b',
      'remote'
    ])
  })
  it('restricts selected project to its saved host', () => {
    expect(
      loopTabIdsFromBoards(
        boards,
        loop({ type: 'project', projectId: 'p', hostId: 'local' }),
        workspaces
      )
    ).toEqual(['a', 'b'])
  })
  it('never broadens a malformed explicit scope into a legacy board loop', () => {
    expect(normalizeAutomationLoop({ ...loop(), scope: { type: 'project' } })).toBeNull()
  })
  it('keeps picked or single-tab recipients inside the selected project', () => {
    const selected = loop({ type: 'project', projectId: 'p', hostId: 'local' })
    selected.trigger.target = { type: 'tab', tabId: 'remote' }
    expect(loopTabIdsFromBoards(boards, selected, workspaces)).toEqual([])
    selected.trigger.target = { type: 'tabs', tabIds: ['b', 'remote', 'a', 'b'] }
    expect(loopTabIdsFromBoards(boards, selected, workspaces)).toEqual(['a', 'b'])
  })
  it('excludes another runtime and dedupes tabs present on multiple boards', () => {
    const index = [...workspaces, { worktreeId: 'cloud', projectId: 'p', hostId: 'runtime:cloud' }]
    const allBoards = {
      ...boards,
      cloud: { cards: [{ kind: 'console', tabId: 'cloud' }], groups: [] },
      b: {
        cards: [
          { kind: 'console', tabId: 'a' },
          { kind: 'console', tabId: 'b' }
        ],
        groups: []
      }
    }
    expect(loopTabIdsFromBoards(allBoards, loop({ type: 'all-consoles' }), index)).toEqual([
      'a',
      'b',
      'remote'
    ])
  })
  it('preserves schedule and runtime history while round-tripping explicit scope', () => {
    const original = {
      ...loop({ type: 'project', projectId: 'p', hostId: 'local' }),
      state: {
        ...newLoopState(),
        runCount: 9,
        lastFiredAt: 123,
        outputCursors: { a: '42' },
        firedAtByTab: { a: 123 }
      }
    }
    const saved = normalizeAutomationLoop(JSON.parse(JSON.stringify(original)))
    expect(saved?.trigger).toEqual(original.trigger)
    expect(saved?.state).toEqual(original.state)
    expect(saved?.scope).toEqual(original.scope)
  })
  it('matches rooms by both path and execution host', () => {
    const repos = [
      { id: 'local', path: '/same', displayName: 'Local', addedAt: 1 },
      { id: 'ssh', path: '/same', displayName: 'SSH', connectionId: 'server', addedAt: 1 }
    ] as Repo[]
    const setups = [
      { repoId: 'local', projectId: 'p', hostId: 'local' },
      { repoId: 'ssh', projectId: 'p', hostId: 'ssh:server' }
    ] as ProjectHostSetup[]
    const rooms = [
      { id: 'room-local', projectGroupId: 'local', folderPath: '/same', name: 'Local room' },
      { id: 'room-ssh', projectGroupId: 'ssh', folderPath: '/same', name: 'SSH room' }
    ] as FolderWorkspace[]
    const groups = [{ id: 'local' }, { id: 'ssh', connectionId: 'server' }] as ProjectGroup[]
    const index = describeLoopWorkspaces(
      {
        'folder:room-local': {},
        'folder:room-ssh': {},
        'local::/worktree': {},
        'ssh::/worktree': {}
      },
      repos,
      setups,
      rooms,
      groups
    )
    expect(index).toMatchObject([
      { worktreeId: 'folder:room-local', projectId: 'p', hostId: 'local' },
      { worktreeId: 'folder:room-ssh', projectId: 'p', hostId: 'ssh:server' },
      { worktreeId: 'local::/worktree', projectId: 'p', hostId: 'local' },
      { worktreeId: 'ssh::/worktree', projectId: 'p', hostId: 'ssh:server' }
    ])
  })
  it('fails closed for unavailable projects and unknown board ownership', () => {
    expect(
      loopTabIdsFromBoards(
        boards,
        loop({ type: 'project', projectId: 'missing', hostId: 'local' }),
        workspaces
      )
    ).toEqual([])
    expect(describeLoopWorkspaces({ orphan: {} }, [])).toEqual([])
    expect(normalizeAutomationLoop({ ...loop(), scope: { type: 'unknown' } })).toBeNull()
  })
  it('does not reclassify a runtime-owned room as an ordinary SSH room', () => {
    const rooms = [
      { id: 'room', name: 'VM', folderPath: '/vm', projectGroupId: 'vm' }
    ] as FolderWorkspace[]
    const groups = [
      { id: 'vm', executionHostId: 'runtime:vm', connectionId: 'runtime-ssh-vm' }
    ] as ProjectGroup[]
    const index = describeLoopWorkspaces({ 'folder:room': {} }, [], [], rooms, groups)
    expect(index[0].hostId).toBe('runtime:vm')
    expect(
      loopTabIdsFromBoards(
        { 'folder:room': { cards: [{ kind: 'console', tabId: 'vm' }] } },
        loop({ type: 'all-consoles' }),
        index
      )
    ).toEqual([])
  })
})
