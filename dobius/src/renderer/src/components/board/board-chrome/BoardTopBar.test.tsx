// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  BOARD_TOP_BAR_ACTIONS_RIGHT_INSET,
  BoardTopBar,
  type BoardTopBarProps
} from './BoardTopBar'

const props: BoardTopBarProps = {
  projects: [],
  activeProjectId: null,
  onSelectProject: () => {},
  workspaces: [],
  activeWorkspaceId: null,
  onSelectWorkspace: () => {},
  onRenameWorkspace: () => {},
  onCreateWorkspace: async () => {},
  onBackToHome: () => {},
  liveCount: 0,
  needsYouCount: 0,
  usage: null,
  avatarLabel: 'A',
  onOpenSkills: () => {},
  onOpenSettings: () => {},
  onOpenAccounts: () => {},
  onResetBoard: () => {},
  onJumpToAttention: () => {}
}

describe('BoardTopBar window chrome layout', () => {
  it('keeps the right actions outside the custom window-control overlay', () => {
    const markup = renderToStaticMarkup(
      <TooltipProvider>
        <BoardTopBar {...props} />
      </TooltipProvider>
    )

    expect(markup).toContain(`style="right:${BOARD_TOP_BAR_ACTIONS_RIGHT_INSET}"`)
    expect(markup).toContain(`data-board-topbar-right-inset="${BOARD_TOP_BAR_ACTIONS_RIGHT_INSET}"`)
    expect(BOARD_TOP_BAR_ACTIONS_RIGHT_INSET).toBe(
      'calc(18px + var(--window-controls-width, 0px))'
    )
  })
})
