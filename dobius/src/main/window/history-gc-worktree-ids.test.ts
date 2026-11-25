import { describe, expect, it, vi } from 'vitest'
import { getKnownWorktreeIdsForHistoryGc } from './history-gc-worktree-ids'

describe('getKnownWorktreeIdsForHistoryGc', () => {
  it('uses persisted metadata keys without probing repo paths', () => {
    const store = {
      getAllWorktreeMeta: vi.fn(() => ({
        'repo-1::/worktree-a': {},
        'repo-2::/worktree-b': {}
      })),
      getFolderWorkspaces: vi.fn(() => [{ id: 'room-1' }])
    }

    expect(getKnownWorktreeIdsForHistoryGc(store as never)).toEqual(
      new Set(['repo-1::/worktree-a', 'repo-2::/worktree-b', 'folder:room-1'])
    )
    expect(store.getAllWorktreeMeta).toHaveBeenCalledTimes(1)
  })
})
