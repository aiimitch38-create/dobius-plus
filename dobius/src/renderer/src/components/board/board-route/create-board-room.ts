import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { activateAndRevealFolderWorkspace } from '@/lib/worktree-activation'
import { useAppStore } from '@/store'

/**
 * Makes a room (folder workspace) on the project's own folder and opens it on the Board.
 * Why no git: Carson, 2026-11-25 — "when I want to add a new workspace, I don't want to add
 * a new work tree". Agents in the room still get their own hidden worktrees as needed.
 */
export async function createBoardRoom(
  repoId: string | null,
  name: string,
  description: string
): Promise<void> {
  const state = useAppStore.getState()
  const repo = state.repos.find((r) => r.id === repoId)
  if (!repo) {
    throw new Error(translate('board.newWorkspace.noProject', 'Pick a project first.'))
  }
  // ponytail: local projects only; SSH rooms need host-aware matching and launch context first.
  if (repo.connectionId) {
    throw new Error(
      translate(
        'board.newWorkspace.remote',
        'Workspaces for remote (SSH) projects are not supported yet.'
      )
    )
  }
  // Rooms live in a project group; an ungrouped project gets one named after it.
  let groupId = repo.projectGroupId ?? null
  if (!groupId) {
    const group = await state.createProjectGroup(repo.displayName)
    if (!group || !(await state.updateRepo(repo.id, { projectGroupId: group.id }))) {
      throw new Error(translate('board.newWorkspace.noGroup', 'Could not set up this project.'))
    }
    groupId = group.id
  }
  const room = await state.createFolderWorkspace({
    projectGroupId: groupId,
    name,
    folderPath: repo.path
  })
  if (!room) {
    throw new Error(translate('board.newWorkspace.failed', 'The workspace was not created.'))
  }
  activateAndRevealFolderWorkspace(room.id, { keepView: true })
  // Why after activation: the room exists either way; a failed note must not invite a duplicate retry.
  if (description && !(await useAppStore.getState().updateFolderWorkspace(room.id, { comment: description }))) {
    toast.error(
      translate('board.newWorkspace.noteFailed', 'Workspace created, but its description was not saved.')
    )
  }
}
