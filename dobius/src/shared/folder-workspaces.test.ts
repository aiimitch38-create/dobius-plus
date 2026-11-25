import { describe, expect, it } from 'vitest'
import type { ProjectGroup } from './types'
import { normalizeFolderWorkspaces } from './folder-workspaces'

const group = (id: string, parentPath: string | null): ProjectGroup => ({
  id,
  name: id,
  parentPath,
  parentGroupId: null,
  createdFrom: 'manual',
  tabOrder: 0,
  isCollapsed: false,
  color: null,
  createdAt: 1,
  updatedAt: 1
})

describe('normalizeFolderWorkspaces', () => {
  it('keeps a room in a manual group when it brings its own folder (survives restart)', () => {
    const rooms = normalizeFolderWorkspaces(
      [
        { id: 'room', projectGroupId: 'manual', name: 'BUGS', folderPath: '/code/app' },
        { id: 'no-path', projectGroupId: 'manual', name: 'Lost' },
        { id: 'inherits', projectGroupId: 'folder', name: 'From group' },
        { id: 'orphan', projectGroupId: 'missing', name: 'Orphan', folderPath: '/x' }
      ],
      [group('manual', null), group('folder', '/code')]
    )
    expect(rooms.map((r) => [r.id, r.folderPath]).sort()).toEqual([
      ['inherits', '/code'],
      ['room', '/code/app']
    ])
  })
})
