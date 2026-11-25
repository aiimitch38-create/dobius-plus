import type { Store } from '../persistence'
import { folderWorkspaceKey } from '../../shared/workspace-scope'

export function getKnownWorktreeIdsForHistoryGc(
  store: Pick<Store, 'getAllWorktreeMeta' | 'getFolderWorkspaces'>
): Set<string> {
  const ids = new Set(Object.keys(store.getAllWorktreeMeta()))
  // Why: Board rooms (folder workspaces) keep terminal history under `folder:<id>`.
  for (const workspace of store.getFolderWorkspaces()) {
    ids.add(folderWorkspaceKey(workspace.id))
  }
  return ids
}
