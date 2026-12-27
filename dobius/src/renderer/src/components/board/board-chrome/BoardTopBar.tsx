import React, { useMemo, useState } from 'react'
import {
  ArrowLeft,
  Briefcase,
  ChevronDown,
  Folder,
  Plus,
  Settings
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { SidebarFeedbackDialog } from '@/components/sidebar/SidebarFeedbackDialog'
import WorktreeContextMenu from '@/components/sidebar/WorktreeContextMenu'
import { translate } from '@/i18n/i18n'
import { fleetPulseTooltip, type FleetPulseSnapshot } from '../../../../../shared/fleet-pulse'
import { cn } from '@/lib/utils'
import { useWorktreeMap } from '@/store/selectors'
import { groupByWorkspacePurpose } from '../../../../../shared/workspace-purpose'
import { BoardAccountMenu } from './BoardAccountMenu'
import { BoardRailButton } from './BoardRailButton'
import { BoardUsagePanel } from './BoardUsagePanel'
import { BoardUsagePill as UsagePillButton } from './BoardUsagePill'
import { BoardWorkspaceTabButton, type BoardWorkspaceTab } from './BoardWorkspaceTabButton'
import { NewWorkspaceDialog } from './NewWorkspaceDialog'
import {
  BOARD_FLOATING_PANEL_CLASS,
  BOARD_PILL_BUTTON_CLASS
} from './board-surface-classes'

export type { BoardWorkspaceTab } from './BoardWorkspaceTabButton'
export type BoardProjectOption = { id: string; name: string }
export type BoardUsagePill = {
  provider: string
  usedPercent: number
  resetDescription: string | null
}

export type BoardTopBarProps = {
  projects: readonly BoardProjectOption[]
  activeProjectId: string | null
  onSelectProject: (id: string) => void
  workspaces: readonly BoardWorkspaceTab[]
  activeWorkspaceId: string | null
  onSelectWorkspace: (id: string) => void
  onRenameWorkspace: (id: string, name: string) => void
  /** New workspace pop-up: makes a room on the project folder (never a git worktree). */
  onCreateWorkspace: (name: string, description: string) => Promise<void>
  /** "Back to home": the Board-look Home screen. */
  onBackToHome: () => void
  liveCount: number
  fleetPulse?: FleetPulseSnapshot | null
  needsYouCount: number
  /** Most-used provider rate-limit window; hidden when no provider reports usage. */
  usage: BoardUsagePill | null
  avatarLabel: string
  onOpenSkills: () => void
  onOpenSettings: () => void
  /** Avatar + usage pill: Settings opened on Accounts (sign-ins and usage limits). */
  onOpenAccounts: () => void
  /** Account menu "Reset board": clears this workspace's board after a confirm. */
  onResetBoard: () => void
  /** Needs-you pill: fly the camera to the console waiting on the user. */
  onJumpToAttention: () => void
}

// Measured (LAYOUT-MAP state A): pills 30px, round controls 32px, 9–10px gaps.
const ROUND_CLASS = 'size-8'
export const BOARD_TOP_BAR_ACTIONS_RIGHT_INSET =
  'calc(18px + var(--window-controls-width, 0px))'

export function BoardTopBar({
  projects,
  activeProjectId,
  onSelectProject,
  workspaces,
  activeWorkspaceId,
  onSelectWorkspace,
  onRenameWorkspace,
  onCreateWorkspace,
  onBackToHome,
  liveCount,
  fleetPulse,
  needsYouCount,
  usage,
  avatarLabel,
  onOpenSkills,
  onOpenSettings,
  onOpenAccounts,
  onResetBoard,
  onJumpToAttention
}: BoardTopBarProps): React.JSX.Element {
  const [usageOpen, setUsageOpen] = useState(false)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [newWorkspaceOpen, setNewWorkspaceOpen] = useState(false)
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set())
  const groups = useMemo(() => groupByWorkspacePurpose(workspaces), [workspaces])
  // Why: the strip stays flat (today's look) until a workspace carries a purpose;
  // a lone "Other" header would be noise.
  const grouped = groups.some((group) => group.purpose !== null)
  const toggleGroup = (key: string): void =>
    setCollapsedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  // Why: the workspace tabs get the sidebar's right-click menu (pin, mark read,
  // sleep, delete…), which needs the full Worktree record, not the tab model.
  const worktreeMap = useWorktreeMap()
  // Why: the Board covers the whole window, so on mac the cluster must clear the
  // traffic lights (the reference starts it at x=86).
  const isMac = navigator.userAgent.includes('Mac')
  const projectName =
    projects.find((p) => p.id === activeProjectId)?.name ??
    translate('board.topBar.noProject', 'No project')
  const pill = cn(BOARD_FLOATING_PANEL_CLASS, BOARD_PILL_BUTTON_CLASS)

  // Why: a bare overflow-x-auto strip only responds to native horizontal input
  // (trackpad swipe, Shift+wheel) — a plain vertical wheel does nothing, so
  // translate vertical wheel delta into horizontal scroll when it's overflowing.
  const handleWorkspaceStripWheel = (event: React.WheelEvent<HTMLDivElement>): void => {
    const el = event.currentTarget
    if (el.scrollWidth <= el.clientWidth) {
      return
    }
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) {
      return
    }
    event.preventDefault()
    // Why: a plain mouse wheel reports deltaMode=1 (DOM_DELTA_LINE, ~3 per
    // notch) while a trackpad reports deltaMode=0 (DOM_DELTA_PIXEL, tens of
    // px per gesture) — applying deltaY as raw pixels made mouse scrolling
    // imperceptibly slow. Scale line-mode deltas up to a comparable pixel step.
    const delta =
      event.nativeEvent.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? event.deltaY * 24
        : event.deltaY
    el.scrollLeft += delta
  }

  const renderTab = (workspace: BoardWorkspaceTab): React.JSX.Element => {
    const tab = (
      <BoardWorkspaceTabButton
        key={workspace.id}
        workspace={workspace}
        active={workspace.id === activeWorkspaceId}
        onSelect={onSelectWorkspace}
        onRename={onRenameWorkspace}
      />
    )
    const worktree = worktreeMap.get(workspace.id)
    return worktree ? (
      // Why: the menu's wrapper div is the flex item; without shrink-0 the
      // pills squash instead of the strip scrolling.
      <div key={workspace.id} className="shrink-0">
        <WorktreeContextMenu worktree={worktree}>{tab}</WorktreeContextMenu>
      </div>
    ) : (
      tab
    )
  }

  return (
    <>
      <div
        className={cn(
          'pointer-events-auto absolute top-[17px] flex items-center gap-[9px]',
          isMac ? 'left-[86px]' : 'left-4'
        )}
      >
        <Button variant="ghost" className={pill} onClick={onBackToHome}>
          <ArrowLeft />
          {translate('board.topBar.backToHome', 'Back to home')}
        </Button>
        <div
          className={cn(
            BOARD_FLOATING_PANEL_CLASS,
            'flex h-9 max-w-[min(56vw,640px)] items-center gap-1 rounded-full px-[5px]'
          )}
        >
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                className={cn(BOARD_PILL_BUTTON_CLASS, 'h-[25px] shrink-0 px-2.5')}
              >
                <Folder className="text-[var(--board-text-muted)]" />
                <span className="max-w-40 truncate">{projectName}</span>
                <ChevronDown className="size-3.5 text-[var(--board-text-muted)]" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" sideOffset={8}>
              {projects.map((project) => (
                <DropdownMenuItem key={project.id} onSelect={() => onSelectProject(project.id)}>
                  <Folder />
                  {project.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <div
            role="tablist"
            aria-label={translate('board.topBar.workspaces', 'Workspaces')}
            className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
            onWheel={handleWorkspaceStripWheel}
          >
            {grouped
              ? groups.map((group, index) => {
                  const collapsed = collapsedGroups.has(group.key)
                  const label =
                    group.purpose ?? translate('board.topBar.purposeOther', 'Other')
                  const containsActive = group.items.some((w) => w.id === activeWorkspaceId)
                  return (
                    <React.Fragment key={group.key}>
                      {index > 0 ? (
                        <span
                          aria-hidden
                          className="mx-0.5 h-4 w-px shrink-0 bg-[var(--board-panel-border)]"
                        />
                      ) : null}
                      <button
                        type="button"
                        aria-expanded={!collapsed}
                        title={
                          collapsed
                            ? translate('board.topBar.expandGroup', 'Show {{group}} workspaces', {
                                group: label
                              })
                            : translate('board.topBar.collapseGroup', 'Hide {{group}} workspaces', {
                                group: label
                              })
                        }
                        onClick={() => toggleGroup(group.key)}
                        className={cn(
                          'flex h-[25px] shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-semibold tracking-[0.04em] uppercase transition-colors',
                          collapsed && containsActive
                            ? 'bg-[var(--board-accent-tint)] text-[var(--board-accent)]'
                            : 'text-[var(--board-text-muted)] hover:bg-[var(--board-panel-2)] hover:text-[var(--board-text)]'
                        )}
                      >
                        <span className="max-w-24 truncate">{label}</span>
                        {collapsed ? (
                          <span className="min-w-[17px] rounded-full bg-[var(--board-panel-2)] px-1 text-center text-[11px] leading-[17px] tabular-nums">
                            {group.items.length}
                          </span>
                        ) : null}
                        <ChevronDown
                          className={cn('size-3 transition-transform', collapsed && '-rotate-90')}
                        />
                      </button>
                      {collapsed ? null : group.items.map(renderTab)}
                    </React.Fragment>
                  )
                })
              : workspaces.map(renderTab)}
          </div>
          <BoardRailButton
            label={translate('board.topBar.addWorkspace', 'New workspace')}
            tooltipSide="bottom"
            className="size-[27px] shrink-0"
            onClick={() => setNewWorkspaceOpen(true)}
          >
            <Plus />
          </BoardRailButton>
        </div>
      </div>

      <div
        data-board-topbar-actions=""
        data-board-topbar-right-inset={BOARD_TOP_BAR_ACTIONS_RIGHT_INSET}
        className="pointer-events-auto absolute top-[17px] right-[18px] flex items-center gap-[9px]"
        style={{ right: BOARD_TOP_BAR_ACTIONS_RIGHT_INSET }}
      >
        {needsYouCount > 0 ? (
          <button
            type="button"
            onClick={onJumpToAttention}
            title={translate('board.topBar.needsYouHint', 'Show the console that needs you')}
            className={cn(
              BOARD_FLOATING_PANEL_CLASS,
              'flex h-6 items-center gap-1.5 rounded-full bg-[var(--board-accent-tint)] px-2.5 text-[12px] font-medium tabular-nums hover:brightness-95'
            )}
          >
            <span className="size-1.5 rounded-full bg-[var(--board-accent)]" aria-hidden />
            {translate('board.topBar.needsYou', '{{count}} need you', { count: needsYouCount })}
          </button>
        ) : null}
        <div
          title={fleetPulseTooltip(fleetPulse ?? null)}
          className={cn(
            BOARD_FLOATING_PANEL_CLASS,
            'flex h-6 items-center gap-1.5 rounded-full bg-[var(--board-status-pill)] px-2.5 text-[12px] font-medium tabular-nums'
          )}
        >
          <span
            className={cn(
              'size-1.5 rounded-full',
              fleetPulse?.admission?.status === 'red'
                ? 'bg-[var(--board-accent)]'
                : fleetPulse?.admission?.status === 'yellow'
                  ? 'bg-amber-400'
                  : 'bg-[var(--board-live)]'
            )}
            aria-hidden
          />
          {translate('board.topBar.live', '{{count}} live', { count: liveCount })}
          {(fleetPulse?.summary.system_error_count ?? 0) > 0 ? (
            <span className="rounded-full bg-[var(--board-accent-tint)] px-1.5 text-[11px]">
              {fleetPulse?.summary.system_error_count} err
            </span>
          ) : null}
          {fleetPulse?.admission ? (
            <span className="text-[11px] opacity-80">{fleetPulse.admission.status}</span>
          ) : null}
        </div>
        {usage ? (
          <BoardUsagePanel
            open={usageOpen}
            onOpenChange={setUsageOpen}
            anchor={<UsagePillButton usage={usage} />}
          />
        ) : null}
        <BoardRailButton
          label={translate('board.topBar.skills', 'Skills')}
          tooltipSide="bottom"
          className={cn(BOARD_FLOATING_PANEL_CLASS, ROUND_CLASS)}
          onClick={onOpenSkills}
        >
          <Briefcase />
        </BoardRailButton>
        <BoardRailButton
          label={translate('board.topBar.settings', 'Settings')}
          tooltipSide="bottom"
          className={cn(BOARD_FLOATING_PANEL_CLASS, ROUND_CLASS)}
          onClick={onOpenSettings}
        >
          <Settings />
        </BoardRailButton>
        <BoardAccountMenu
          avatarLabel={avatarLabel}
          onOpenAccounts={onOpenAccounts}
          onResetBoard={onResetBoard}
          onSendFeedback={() => setFeedbackOpen(true)}
        />
      </div>
      <SidebarFeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} />
      <NewWorkspaceDialog
        open={newWorkspaceOpen}
        onOpenChange={setNewWorkspaceOpen}
        onCreate={onCreateWorkspace}
      />
    </>
  )
}
