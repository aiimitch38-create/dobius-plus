import { describe, expect, it } from 'vitest'
import { createTestStore, makeTab } from './store-test-helpers'
import { EMPTY_BOARD } from './board-state'
import { parseWorkspaceSession } from '../../../../shared/workspace-session-schema'

const leafId = '3f17c501-bde7-4bcb-b8a1-baa949531184'
const paneKey = `tab-1:${leafId}`
const providerSession = { key: 'session_id' as const, id: 'exact-thread-1' }
const launchConfig = { agentArgs: '--model gpt-5', agentEnv: { CODEX_PROFILE: 'original' } }

function fixture() {
  const store = createTestStore()
  store.setState({
    tabsByWorktree: { 'wt-1': [makeTab({ id: 'tab-1', worktreeId: 'wt-1' })] },
    terminalLayoutsByTabId: {
      'tab-1': {
        root: { type: 'leaf', leafId },
        activeLeafId: leafId,
        expandedLeafId: null,
        ptyIdsByLeafId: { [leafId]: 'pty-original' }
      }
    }
  })
  const status = (state: 'working' | 'done', interrupted = false, time = 10) => {
    store.getState().setAgentStatus(
      paneKey,
      { state, prompt: 'Do not replay this task', agentType: 'codex', interrupted },
      'Fox',
      { updatedAt: time, stateStartedAt: time },
      { tabId: 'tab-1', worktreeId: 'wt-1' },
      {
        providerSession,
        ptyId: 'pty-original',
        launchToken: 'launch-original',
        connectionId: null
      }
    )
  }
  store.getState().registerAgentLaunchConfig(paneKey, launchConfig, {
    agentType: 'codex',
    launchToken: 'launch-original',
    tabId: 'tab-1',
    leafId
  })
  status('working')
  return { store, status }
}

describe('idle conversation continuity', () => {
  it('retains exact conversation and launch settings when a turn completes at the prompt', () => {
    const { store, status } = fixture()
    status('done', false, 20)
    expect(store.getState().sleepingAgentSessionsByPaneKey[paneKey]).toMatchObject({
      state: 'done',
      origin: 'live',
      agent: 'codex',
      providerSession,
      launchConfig,
      resumeOwner: { worktreeId: 'wt-1', tabId: 'tab-1', leafId, ptyId: 'pty-original' }
    })
    // Launch tokens left in a shell still cannot authorize unrelated later commands.
    expect(store.getState().agentLaunchConfigByPaneKey[paneKey]).toBeUndefined()
  })

  it('captures the idle conversation on reopen without changing its tab or draft', () => {
    const { store, status } = fixture()
    status('done', false, 20)
    const tabs = store.getState().tabsByWorktree
    const pending = { command: 'draft only', draftPrompt: 'unsent user text' }
    const boards = {
      'wt-1': {
        ...EMPTY_BOARD,
        cards: [
          {
            kind: 'console' as const,
            id: 'fox-card',
            tabId: 'tab-1',
            title: 'Fox',
            agentKind: 'codex',
            x: 0,
            y: 0,
            w: 400,
            h: 300,
            z: 1
          }
        ]
      }
    }
    const editorDrafts = { '/tmp/unsaved.md': 'unsaved text' }
    store.setState({
      pendingStartupByTabId: { 'tab-1': pending },
      boardsByWorktree: boards,
      editorDrafts
    })
    store.getState().captureAllSleepingAgentSessions()
    const record = store.getState().sleepingAgentSessionsByPaneKey[paneKey]
    expect(record).toMatchObject({ state: 'done', origin: 'quit', providerSession, launchConfig })
    expect(store.getState().tabsByWorktree).toBe(tabs)
    expect(store.getState().pendingStartupByTabId['tab-1']).toBe(pending)
    expect(store.getState().boardsByWorktree).toBe(boards)
    expect(store.getState().editorDrafts).toBe(editorDrafts)
    const reopened = parseWorkspaceSession(
      JSON.parse(
        JSON.stringify({
          activeRepoId: null,
          activeWorktreeId: 'wt-1',
          activeTabId: 'tab-1',
          tabsByWorktree: tabs,
          terminalLayoutsByTabId: store.getState().terminalLayoutsByTabId,
          sleepingAgentSessionsByPaneKey: store.getState().sleepingAgentSessionsByPaneKey
        })
      )
    )
    expect(reopened.ok).toBe(true)
    if (reopened.ok) {
      expect(reopened.value.sleepingAgentSessionsByPaneKey?.[paneKey]).toEqual(record)
    }
  })

  it('preserves deliberate interruptions through quit capture', () => {
    const { store, status } = fixture()
    status('done', true, 20)
    store.getState().captureAllSleepingAgentSessions()
    expect(store.getState().sleepingAgentSessionsByPaneKey[paneKey]).toBeUndefined()
  })

  it('clears recovery authorization when the agent command exits to the shell', () => {
    const { store } = fixture()
    store.getState().dropAgentStatus(paneKey)
    store.getState().captureAllSleepingAgentSessions()
    expect(store.getState().sleepingAgentSessionsByPaneKey[paneKey]).toBeUndefined()
  })

  it('does not inherit the previous conversation when a different agent starts in the pane', () => {
    const { store, status } = fixture()
    status('done', false, 20)
    store
      .getState()
      .setAgentStatus(
        paneKey,
        { state: 'working', prompt: 'new manual command', agentType: 'claude' },
        'Claude',
        { updatedAt: 30, stateStartedAt: 30 },
        { tabId: 'tab-1', worktreeId: 'wt-1' },
        { ptyId: 'pty-original', launchToken: 'launch-original', connectionId: null }
      )
    expect(store.getState().sleepingAgentSessionsByPaneKey[paneKey]).toBeUndefined()
  })
})
