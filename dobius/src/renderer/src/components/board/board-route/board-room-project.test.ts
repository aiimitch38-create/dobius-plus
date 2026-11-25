import { describe, expect, it } from 'vitest'
import { boardPortOwner, boardRepoIdForWorkspace } from './board-room-project'

const room = {
  id: 'r1',
  name: 'BUGS',
  folderPath: '/code/app',
  projectGroupId: 'g',
  connectionId: null,
  comment: '',
  isArchived: false,
  createdAt: 1
}
const state = {
  folderWorkspaces: [room],
  projectGroups: [{ id: 'g', connectionId: null }],
  repos: [{ id: 'repo', path: '/code/app' }],
  worktreesByRepo: {
    repo: [
      { id: 'repo::/code/app', path: '/code/app' },
      { id: 'repo::/code/wt', path: '/code/wt' }
    ]
  },
  getKnownWorktreeById: (id: string) =>
    id === 'folder:r1'
      ? { repoId: 'folder-workspace:g', path: '/code/app' }
      : { repoId: 'repo', path: '/code/wt' }
} as unknown as Parameters<typeof boardPortOwner>[0]

describe('board room project helpers', () => {
  it('maps a room to the project whose folder it sits on', () => {
    expect(boardRepoIdForWorkspace(state, 'folder:r1')).toBe('repo')
    expect(boardRepoIdForWorkspace(state, 'repo::/code/wt')).toBe('repo')
    expect(boardRepoIdForWorkspace(state, null)).toBeNull()
  })

  it('credits a room’s dev servers to the main checkout on the same folder', () => {
    expect(boardPortOwner(state, 'folder:r1')).toEqual({ repoId: 'repo', ownerId: 'repo::/code/app' })
    expect(boardPortOwner(state, 'repo::/code/wt')).toEqual({
      repoId: 'repo',
      ownerId: 'repo::/code/wt'
    })
  })
})
