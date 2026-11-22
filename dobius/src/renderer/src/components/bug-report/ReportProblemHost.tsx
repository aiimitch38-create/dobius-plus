import React, { useCallback, useEffect, useState } from 'react'
import {
  BoardReportDialog,
  type BoardReportPrefill
} from '@/components/board/board-chrome/BoardReportDialog'
import { SidebarFeedbackDialog } from '@/components/sidebar/SidebarFeedbackDialog'
import { translate } from '@/i18n/i18n'
import { ElementPickOverlay } from './ElementPickOverlay'
import { OPEN_REPORT_PROBLEM_EVENT, START_BUG_PICK_EVENT } from './report-problem-events'
import { useBugPickShortcut } from './useBugPickShortcut'

type OpenDialog = 'report' | 'feedback' | null

function pickedTitle(element: HTMLElement): string {
  const label = (element.getAttribute('aria-label') || element.textContent || '').trim()
  const name = label ? label.slice(0, 40) : element.tagName.toLowerCase()
  return translate('board.report.pickedTitle', 'Problem with "{{name}}"', { name })
}

// Why one host: the status bar button and the hotkey both open the same
// Kanban report dialog, so a bug card always takes the one path auto-fix reads.
export function ReportProblemHost(): React.JSX.Element {
  const [dialog, setDialog] = useState<OpenDialog>(null)
  const [picking, setPicking] = useState(false)
  // Why a key: each open starts a fresh dialog with its own prefill.
  const [session, setSession] = useState<{ key: number; prefill?: BoardReportPrefill }>({
    key: 0
  })

  const openReport = useCallback((prefill?: BoardReportPrefill): void => {
    setSession((current) => ({ key: current.key + 1, prefill }))
    setDialog('report')
  }, [])

  const startPick = useCallback((): void => {
    setDialog(null)
    setPicking(true)
  }, [])

  useBugPickShortcut(startPick, !picking)

  useEffect(() => {
    const open = (): void => openReport()
    window.addEventListener(OPEN_REPORT_PROBLEM_EVENT, open)
    window.addEventListener(START_BUG_PICK_EVENT, startPick)
    return () => {
      window.removeEventListener(OPEN_REPORT_PROBLEM_EVENT, open)
      window.removeEventListener(START_BUG_PICK_EVENT, startPick)
    }
  }, [openReport, startPick])

  const onPick = useCallback(
    (element: HTMLElement): void => {
      setPicking(false)
      openReport({ title: pickedTitle(element), context: '', images: [] })
    },
    [openReport]
  )

  return (
    <>
      {picking ? <ElementPickOverlay onPick={onPick} onCancel={() => setPicking(false)} /> : null}
      <BoardReportDialog
        key={session.key}
        prefill={session.prefill}
        open={dialog === 'report'}
        onOpenChange={(open) => setDialog(open ? 'report' : null)}
        onSendFeedbackInstead={() => setDialog('feedback')}
      />
      <SidebarFeedbackDialog
        open={dialog === 'feedback'}
        onOpenChange={(open) => setDialog(open ? 'feedback' : null)}
      />
    </>
  )
}
