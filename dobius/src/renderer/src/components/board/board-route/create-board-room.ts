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
  // Rooms live in a project group; an ungrouped project gets one named after it.
  let groupId = repo.projectGroupId ?? null
  if (!groupId) {
    const group = await state.createProjectGroup(repo.displayName)
    if (!group) {
      throw new Error(translate('board.newWorkspace.noGroup', 'Could not set up this project.'))
    }
    groupId = group.id
    await state.updateRepo(repo.id, { projectGroupId: groupId })
  }
  const room = await state.createFolderWorkspace({
    projectGroupId: groupId,
    name,
    folderPath: repo.path,
    ...(repo.connectionId ? { connectionId: repo.connectionId } : {})
  })
  if (!room) {
    throw new Error(translate('board.newWorkspace.failed', 'The workspace was not created.'))
  }
  if (description) {
    await useAppStore.getState().updateFolderWorkspace(room.id, { comment: description })
  }
  activateAndRevealFolderWorkspace(room.id, { keepView: true })
}
