// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { StatusBarReportProblemButton } from '../status-bar/StatusBarReportProblemButton'
import { ReportProblemHost } from './ReportProblemHost'

vi.mock('@/components/sidebar/SidebarFeedbackDialog', () => ({
  SidebarFeedbackDialog: () => null
}))

afterEach(cleanup)

describe('Report a problem from the status bar', () => {
  it('opens the Kanban report dialog when the status bar bug button is clicked', () => {
    render(
      <TooltipProvider>
        <StatusBarReportProblemButton />
        <ReportProblemHost />
      </TooltipProvider>
    )
    expect(screen.queryByText('Report a bug or request a change')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Report a problem' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText('Add to Kanban')).toBeTruthy()
  })
})
