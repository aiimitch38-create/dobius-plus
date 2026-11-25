# TASK new-workspace-popup: + makes a room, not a git worktree (Kanban 24a4bc72)

**What (Carson, 2026-11-25).** "We need a new workspace pop-up. Instead of when I want to add a new
workspace, I don't want to add a new work tree so it doesn't keep doing that." Chose option (a): a
workspace is just a room (name + purpose + its own Board) on the main project's code. No branch, no
worktree folder. Agents in it get their own hidden worktrees as needed. Related: 95e36c35 (2.4.7 tab
filter), 44181fac.

**Why now.** On 2026-11-25 deleting the main-checkout chip removed the whole project (git cannot delete
a primary checkout, so `delete-worktree-flow.ts` removes the project instead). Re-adding it lost every
`worktreeMeta.dobiusCreationSource`, which 2.4.7's `isAgentWorktree` filter relies on, so every
worktree came back as a top tab.

## Reuse, don't invent

Dobius already has **folder workspaces** (`shared/types.ts` `FolderWorkspace`: id, name, folderPath,
purpose, projectGroupId; `store.createFolderWorkspace`; `window.api.folderWorkspaces.create`;
`activateAndRevealFolderWorkspace`; key `folder:<id>`). A folder workspace is a named room on a folder
with its own terminals and no git worktree. That is option (a). Its identity is its own id, not the
repo id, so removing and re-adding the project does not wipe it.

## Changes

1. **New pop-up** `NewWorkspaceDialog` (shadcn Dialog, STYLEGUIDE tokens): Name, Purpose (one line,
   "what this room is for"). Create -> `createFolderWorkspace({ name, folderPath: repo.path,
   projectGroupId: repo.projectGroupId, purpose })`, then activate it. No git call at all.
2. **+ wiring** `use-board-top-bar-props.ts` `onAddWorkspace`: open the new dialog instead of
   `new-workspace-composer` (the "Create worktree" modal stays reachable from Source Control).
3. **Top tabs** `board-workspace-tabs.ts` / `use-board-route-data.ts`: tabs = main checkout + the
   repo's folder workspaces + legacy desktop-made worktrees (FEATURES HUB, BUGS, Research keep
   working). Agent worktrees stay hidden (existing rule).
4. **What the room is for**: stored in the room's existing `comment` field (the `purpose` field is a short grouping label) and shown on the tab tooltip. Board
   header. (A separate .md file per room is deferred; say so if wanted.)
5. **Safer delete**: the main-checkout delete confirmation names the consequence: "This removes the
   whole <project> project from Dobius+ (files stay on disk)."

## Verify

- Unit: tab builder includes folder workspaces, excludes agent worktrees; dialog creates with no git.
- `pnpm run typecheck`, targeted vitest, oxlint (+ react-doctor config) on changed files.
- Dev copy (WB-devcopy, isolated userData): + -> pop-up -> create "TEST ROOM" -> `git worktree list`
  unchanged, one new tab, its Board opens, purpose shows. Remove + re-add the project: rooms remain,
  agent worktrees hidden. Screenshots.
- Codex review before install. Carson picks the version number. Install only via the gated installer.

## Risks

- The Board keys by `activeWorktreeId`; must confirm it resolves for `folder:<id>` (spike first).
- Folder workspaces belong to a project group; a repo with no group needs one (check before create).
- Two workspaces on the same folder share files on disk (by design for option a).
