import React from 'react'
import { Bug } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { translate } from '@/i18n/i18n'
import { requestOpenReportProblem } from '../bug-report/report-problem-events'

// Ported from Line A's status bar bug button (#18); here it files a Kanban
// bug card through the board's report dialog instead of a GitHub issue.
export function StatusBarReportProblemButton(): React.JSX.Element {
  const label = translate('board.report.statusBarLabel', 'Report a problem')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          onClick={requestOpenReportProblem}
          className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <Bug className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
