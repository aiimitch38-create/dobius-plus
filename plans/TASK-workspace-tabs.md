# TASK workspace-tabs: top tabs = workspaces, not git worktrees (Kanban 95e36c35)

**What (Carson, 2026-11-25).** "They shouldn't be creating new Git work trees up top. Git work trees go on like the GitHub button down below where I can see every work tree." A workspace (BUGS, Research, FEATURES HUB) is a room for one kind of work; agents for a card run inside the matching workspace; their git worktree is hidden plumbing.

**Changes.**
1. Top tabs (`board-workspace-tabs.ts`) skip worktrees an agent made (`dobiusCreationSource` 'runtime' or 'cli'), except the one currently open. `dobiusCreationSource` is passed to the renderer's Worktree (3 merge sites). Carson's workspaces are all 'desktop'; nothing is migrated or deleted.
2. Source Control "workspaces" view already lists every non-archived worktree with its branch: unchanged, so hidden worktrees stay reachable there.
3. `board spawn-console --workdir <selector>`: the console card goes on `--worktree`'s Board, the agent `cd`s into the workdir worktree before starting. Refused when the workdir is a bug auto-fix worktree (its restricted Claude is keyed on the board folder).
4. lead.json `boardWorkspace` (worktree selector, e.g. `name:BUGS`): the lead console and its workers appear on that workspace's Board; the lead still works in its own folder. Seed tells the lead the exact spawn/list flags.
5. Purpose labels already exist (sidebar context menu): unchanged.

**Not in scope.** Moving bug auto-fix consoles; deleting LEAD-DOBIUS or old autofix worktrees (needs Carson's OK); a UI toggle to pin a hidden worktree as a tab.

**Test.** Unit tests for tab filtering, workdir event/command, lead seed/config; typecheck, lint; Codex review; sealed test copy screenshot of the top bar.
