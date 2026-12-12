import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { makeTab } from '@/store/slices/store-test-helpers'
import type { SleepingAgentSessionRecord } from '../../../shared/agent-session-resume'
import { resumeSleepingAgentSessionsForWorktree } from './resume-sleeping-agent-session'

const initial = useAppStore.getState()
const leafId = '11111111-1111-4111-8111-111111111111'
const paneKey = `tab-1:${leafId}`

afterEach(() => {
  useAppStore.setState(initial, true)
  vi.unstubAllGlobals()
})

it.each(['quit', 'live'] as const)(
  'leaves a hidden %s conversation on its original card tab',
  async (origin) => {
    const claimAgentResume = vi.fn()
    vi.stubGlobal('window', { api: { pty: { claimAgentResume } } })
    const record: SleepingAgentSessionRecord = {
      origin,
      state: 'done',
      paneKey,
      tabId: 'tab-1',
      worktreeId: 'wt-1',
      agent: 'codex',
      providerSession: { key: 'session_id', id: 'exact-thread' },
      prompt: 'never replay',
      capturedAt: 1,
      updatedAt: 1,
      connectionId: null,
      resumeOwner: {
        authority: { kind: 'local' },
        worktreeId: 'wt-1',
        tabId: 'tab-1',
        leafId,
        paneKey,
        ptyId: 'surviving-pty',
        launchToken: 'original-launch',
        agent: 'codex',
        providerSession: { key: 'session_id', id: 'exact-thread' }
      }
    }
    const alias: SleepingAgentSessionRecord = {
      ...record,
      origin: 'worktree-sleep',
      state: 'working',
      paneKey: `missing-tab:${leafId}`,
      tabId: 'missing-tab',
      capturedAt: 20,
      updatedAt: 20,
      resumeOwner: {
        ...record.resumeOwner!,
        tabId: 'missing-tab',
        paneKey: `missing-tab:${leafId}`
      }
    }
    useAppStore.setState({
      activeWorktreeId: 'another-worktree',
      tabsByWorktree: { 'wt-1': [makeTab({ id: 'tab-1', worktreeId: 'wt-1' })] },
      terminalLayoutsByTabId: {
        'tab-1': {
          root: { type: 'leaf', leafId },
          activeLeafId: leafId,
          expandedLeafId: null,
          ptyIdsByLeafId: { [leafId]: 'surviving-pty' }
        }
      },
      sleepingAgentSessionsByPaneKey: { [record.paneKey]: record, [alias.paneKey]: alias }
    })
    expect(await resumeSleepingAgentSessionsForWorktree('wt-1')).toBe(0)
    const state = useAppStore.getState()
    expect(state.tabsByWorktree['wt-1']).toHaveLength(1)
    expect(state.pendingStartupByTabId).toEqual({})
    expect(state.sleepingAgentSessionsByPaneKey[record.paneKey]).toBe(record)
    expect(state.sleepingAgentSessionsByPaneKey[alias.paneKey]).toBeUndefined()
    expect(claimAgentResume).not.toHaveBeenCalled()
  }
)
