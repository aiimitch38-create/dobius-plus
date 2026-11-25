import { describe, expect, it } from 'vitest'
import {
  boardRoomTabs,
  boardWorkspaceTabs,
  localRooms,
  repoIdForRoom,
  type BoardRoomSource
} from './board-workspace-tabs'

describe('boardWorkspaceTabs', () => {
  it('drops archived worktrees, orders by sortOrder and falls back to the branch name', () => {
    const tabs = boardWorkspaceTabs(
      [
        {
          id: 'b',
          displayName: '',
          branch: 'refs/heads/feature/x',
          isArchived: false,
          sortOrder: 2
        },
        { id: 'a', displayName: 'Main', branch: 'main', isArchived: false, sortOrder: 1 },
        { id: 'c', displayName: 'Old', branch: 'old', isArchived: true, sortOrder: 0 }
      ],
      { a: 2 }
    )
    expect(tabs).toEqual([
      { id: 'a', name: 'Main', count: 2 },
      { id: 'b', name: 'feature/x', count: 0 }
    ])
  })

  it('carries the purpose label through for top-bar grouping', () => {
    const tabs = boardWorkspaceTabs(
      [
        {
          id: 'a',
          displayName: 'API',
          branch: 'api',
          isArchived: false,
          sortOrder: 1,
          purpose: 'Backend'
        },
        { id: 'b', displayName: 'Misc', branch: 'misc', isArchived: false, sortOrder: 2 }
      ],
      {}
    )
    expect(tabs).toEqual([
      { id: 'a', name: 'API', count: 0, purpose: 'Backend' },
      { id: 'b', name: 'Misc', count: 0 }
    ])
  })

  it('keeps agent-made git worktrees off the top tabs unless one is open', () => {
    const rows = [
      {
        id: 'bugs',
        displayName: 'BUGS',
        branch: 'b',
        isArchived: false,
        sortOrder: 1,
        dobiusCreationSource: 'desktop' as const
      },
      { id: 'main', displayName: '', branch: 'main', isArchived: false, sortOrder: 0 },
      {
        id: 'lead',
        displayName: 'LEAD-DOBIUS',
        branch: 'l',
        isArchived: false,
        sortOrder: 2,
        dobiusCreationSource: 'runtime' as const
      },
      {
        id: 'cli',
        displayName: 'cli-made',
        branch: 'c',
        isArchived: false,
        sortOrder: 3,
        dobiusCreationSource: 'cli' as const
      }
    ]
    expect(boardWorkspaceTabs(rows, {}).map((t) => t.id)).toEqual(['main', 'bugs'])
    expect(boardWorkspaceTabs(rows, {}, 'lead').map((t) => t.id)).toEqual(['main', 'bugs', 'lead'])
  })
})

describe('boardRoomTabs', () => {
  const room = (id: string, extra: Partial<BoardRoomSource> = {}): BoardRoomSource => ({
    id,
    name: id.toUpperCase(),
    folderPath: '/code/app',
    comment: '',
    projectGroupId: 'g',
    connectionId: null,
    isArchived: false,
    createdAt: 1,
    ...extra
  })

  it('shows only live rooms on the project folder, oldest first, with their description', () => {
    const tabs = boardRoomTabs(
      [
        room('b', { createdAt: 2, comment: ' Bugs go here ' }),
        room('a'),
        room('other', { folderPath: '/code/elsewhere' }),
        room('gone', { isArchived: true })
      ],
      '/code/app/',
      { 'folder:b': 3 }
    )
    expect(tabs).toEqual([
      { id: 'folder:a', name: 'A', count: 0 },
      { id: 'folder:b', name: 'B', count: 3, description: 'Bugs go here' }
    ])
  })

  it('shows nothing without a project folder', () => {
    expect(boardRoomTabs([room('a')], null, {})).toEqual([])
  })

  it('keeps remote rooms out, whether the room or its group is on SSH', () => {
    const rooms = [
      room('local', { projectGroupId: 'g-local' }),
      room('own-ssh', { projectGroupId: 'g-local', connectionId: 'host' }),
      room('group-ssh', { projectGroupId: 'g-ssh' })
    ]
    const groups = [{ id: 'g-local' }, { id: 'g-ssh', connectionId: 'host' }]
    expect(localRooms(rooms, groups).map((r) => r.id)).toEqual(['local'])
  })
})

describe('repoIdForRoom', () => {
  it('finds the project by folder path, so a re-added project still matches', () => {
    const repos = [
      { id: 'old', path: '/code/x' },
      { id: 'new-id', path: '/code/app' }
    ]
    expect(repoIdForRoom({ folderPath: '/code/app' }, repos)).toBe('new-id')
    expect(repoIdForRoom({ folderPath: '/nope' }, repos)).toBeNull()
    const withRemote = [{ id: 'ssh', path: '/code/app', connectionId: 'host-b' }, ...repos]
    expect(repoIdForRoom({ folderPath: '/code/app' }, withRemote)).toBe('new-id')
    expect(repoIdForRoom(undefined, repos)).toBeNull()
  })
})
