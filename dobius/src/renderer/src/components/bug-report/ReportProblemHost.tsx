import React, { useEffect, useState } from 'react'
import { BoardReportDialog } from '@/components/board/board-chrome/BoardReportDialog'
import { SidebarFeedbackDialog } from '@/components/sidebar/SidebarFeedbackDialog'
import { OPEN_REPORT_PROBLEM_EVENT } from './report-problem-events'

type OpenDialog = 'report' | 'feedback' | null

// Why one host: the status bar button and the hotkey both open the same
// Kanban report dialog, so a bug card always takes the one path auto-fix reads.
export function ReportProblemHost(): React.JSX.Element {
  const [dialog, setDialog] = useState<OpenDialog>(null)

  useEffect(() => {
    const open = (): void => setDialog('report')
    window.addEventListener(OPEN_REPORT_PROBLEM_EVENT, open)
    return () => window.removeEventListener(OPEN_REPORT_PROBLEM_EVENT, open)
  }, [])

  return (
    <>
      <BoardReportDialog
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
