import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  BoardReportDialog,
  type BoardReportPrefill
} from '@/components/board/board-chrome/BoardReportDialog'
import { SidebarFeedbackDialog } from '@/components/sidebar/SidebarFeedbackDialog'
import { collectPickedElement } from './collect-picked-element'
import { ElementPickOverlay } from './ElementPickOverlay'
import { OPEN_REPORT_PROBLEM_EVENT, START_BUG_PICK_EVENT } from './report-problem-events'
import { useBugPickShortcut } from './useBugPickShortcut'

type OpenDialog = 'report' | 'feedback' | null

// Why one host: the status bar button and the hotkey both open the same
// Kanban report dialog, so a bug card always takes the one path auto-fix reads.
export function ReportProblemHost(): React.JSX.Element {
  const [dialog, setDialog] = useState<OpenDialog>(null)
  const [picking, setPicking] = useState(false)
  // Why a key: each open starts a fresh dialog with its own prefill.
  const [session, setSession] = useState<{ key: number; prefill?: BoardReportPrefill }>({
    key: 0
  })

  // Why a token: a second pick (or an unmount) while one is still capturing
  // wins; the stale capture never opens a dialog.
  const pickToken = useRef(0)
  useEffect(
    () => () => {
      pickToken.current += 1
    },
    []
  )

  const openReport = useCallback((prefill?: BoardReportPrefill): void => {
    setSession((current) => ({ key: current.key + 1, prefill }))
    setDialog('report')
  }, [])

  const startPick = useCallback((): void => {
    pickToken.current += 1
    setDialog(null)
    setPicking(true)
  }, [])

  useBugPickShortcut(startPick, !picking)

  useEffect(() => {
    const open = (): void => {
      pickToken.current += 1
      openReport()
    }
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
      const token = ++pickToken.current
      void collectPickedElement(element)
        .catch((error: unknown) => {
          // Why still open: the note is worth more than the lost evidence.
          console.warn('[bug-report] could not collect the picked element:', error)
          return undefined
        })
        .then((prefill) => {
          if (token === pickToken.current) {
            openReport(prefill)
          }
        })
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
