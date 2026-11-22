// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { StatusBarReportProblemButton } from '../status-bar/StatusBarReportProblemButton'
import { ReportProblemHost } from './ReportProblemHost'
import { requestBugPick } from './report-problem-events'
import { uninstallBugPickInputGateForTest } from '@/lib/bug-pick-input-gate'

vi.mock('@/components/sidebar/SidebarFeedbackDialog', () => ({
  SidebarFeedbackDialog: () => null
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn() } }))

const FAKE_TOKEN = `ghp_${'d'.repeat(36)}`
const createMock = vi.fn()
const updateMock = vi.fn()
const addAttachmentMock = vi.fn()
const captureMock = vi.fn()

beforeEach(() => {
  createMock.mockReset().mockImplementation(async (input: { description: string }) => ({
    id: 'card-1',
    description: input.description
  }))
  updateMock.mockReset().mockResolvedValue({ id: 'card-1' })
  addAttachmentMock
    .mockReset()
    .mockResolvedValue({ id: 'a1', path: '/attachments/card-1/picked-element.png' })
  captureMock.mockReset().mockResolvedValue({
    screenshotBase64: 'iVBORwECAw==',
    logTail: [`pty spawn failed token=${FAKE_TOKEN}`]
  })
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      vertexTasks: { create: createMock, update: updateMock, addAttachment: addAttachmentMock },
      updater: { getVersion: vi.fn().mockResolvedValue('2.1.9') },
      bugReport: { capture: captureMock }
    }
  })
})

afterEach(() => {
  cleanup()
  uninstallBugPickInputGateForTest()
})

function renderHost(): void {
  render(
    <TooltipProvider>
      <button type="button" aria-label="Broken save">
        Save
      </button>
      <StatusBarReportProblemButton />
      <ReportProblemHost />
    </TooltipProvider>
  )
}

describe('Report a problem from the status bar', () => {
  it('opens the Kanban report dialog when the status bar bug button is clicked', () => {
    renderHost()
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Report a problem' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText('Add to Kanban')).toBeTruthy()
  })
})

describe('pick an element, then file it', () => {
  it('files exactly one bug card with the cropped screenshot and redacted context', async () => {
    renderHost()
    const target = screen.getByRole('button', { name: 'Broken save' })
    document.elementsFromPoint = vi.fn(() => [target])
    act(() => requestBugPick())
    act(() => {
      target.click()
    })

    const title = (await screen.findByLabelText('Title')) as HTMLInputElement
    expect(title.value).toBe('Problem with "Broken save"')
    expect(captureMock).toHaveBeenCalledTimes(1)
    expect(await screen.findByAltText('picked-element.png')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Details (optional)'), {
      target: { value: 'Save does nothing.' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add to Kanban' }))

    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1))
    expect(createMock).toHaveBeenCalledTimes(1)
    const input = createMock.mock.calls[0][0]
    expect(input.type).toBe('bug')
    expect(input.labels).toContain('bug')
    expect(input.description.startsWith('Save does nothing.\n\nPicked element')).toBe(true)
    expect(input.description).toContain('- Element: <button> "Broken save"')
    expect(input.description).toContain('Main log tail (last 1 lines)')
    expect(input.description).not.toContain(FAKE_TOKEN)
    expect(addAttachmentMock).toHaveBeenCalledTimes(1)
    expect(addAttachmentMock).toHaveBeenCalledWith('card-1', {
      name: 'picked-element.png',
      mime: 'image/png',
      dataBase64: 'iVBORwECAw=='
    })
    expect(updateMock.mock.calls[0][1].description).toContain(
      'Screenshot: /attachments/card-1/picked-element.png'
    )
  })

  it('still opens the dialog when the capture fails', async () => {
    captureMock.mockRejectedValue(new Error('no window'))
    renderHost()
    const target = screen.getByRole('button', { name: 'Broken save' })
    document.elementsFromPoint = vi.fn(() => [target])
    act(() => requestBugPick())
    act(() => {
      target.click()
    })
    expect(((await screen.findByLabelText('Title')) as HTMLInputElement).value).toBe(
      'Problem with "Broken save"'
    )
    expect(screen.queryByAltText('picked-element.png')).toBeNull()
  })
})
