import { describe, expect, it } from 'vitest'
import { boardWorkspaceTabs } from './board-workspace-tabs'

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
