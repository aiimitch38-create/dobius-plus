import type { Store } from '../persistence'
import type { AutomationLoop } from '../../shared/automations-types'
import { describeLoopWorkspaces } from '../../shared/automation-loop-workspaces'
import { loopContextAllowed, loopScopeWorkspaceIds } from '../../shared/automation-loop-scope'
import { loopTabIdsFromBoards } from './board-group-members'

export type LoopScopeStore = Pick<Store, 'getUI'> &
  Partial<
    Pick<Store, 'getRepos' | 'getProjectHostSetups' | 'getFolderWorkspaces' | 'getProjectGroups'>
  >

export function loopWorkspaces(store: LoopScopeStore) {
  return describeLoopWorkspaces(
    store.getUI().boardsByWorktree ?? {},
    store.getRepos?.() ?? [],
    store.getProjectHostSetups?.() ?? [],
    store.getFolderWorkspaces?.() ?? [],
    store.getProjectGroups?.() ?? []
  )
}

export function resolveLoopTabIds(store: LoopScopeStore, loop: AutomationLoop): string[] {
  const workspaces = loop.scope ? loopWorkspaces(store) : []
  return loopContextAllowed(loop, workspaces)
    ? loopTabIdsFromBoards(store.getUI().boardsByWorktree, loop, workspaces)
    : []
}

export function loopVisibleWorkspaceIds(store: LoopScopeStore, loop: AutomationLoop): string[] {
  return loopScopeWorkspaceIds(loop, loop.scope ? loopWorkspaces(store) : [])
}
