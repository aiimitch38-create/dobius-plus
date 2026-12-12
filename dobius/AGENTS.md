# AGENTS.md

This worktree shares `~/Projects (Code)/Dobius/dobius-plus`; releases use
`scripts/install-dobius-gated.sh` from the worktree root.

## Product Vision

Read [`VISION.md`](./VISION.md) before any work that touches scope,
architecture, or what Adam is allowed to do. It's Carson's north star for what
Dobius is becoming — the central workstation every one of his businesses runs
through, with Adam as a full-presence personal agent, not a bolt-on chatbot.

## Canonical Workspace and Installed App

For the current installed-release integration line, use the linked worktree
`~/Projects (Code)/Dobius/dobius-current`, branch `integration/dobius-current`.
Read `../CURRENT-SOURCE.txt` and `../current-release.json` first. This line starts
from installed build93 / `c798d5b6`; carry selected older fixes forward while
preserving that ancestry. The older canonical checkout's dirty work and the
historical installed-source checkout must remain intact.

This `dobius/` directory is the app source (Dobius+ V2) inside the one real
Dobius+ repo: `~/Projects (Code)/Dobius/dobius-plus`.

- Edit this copy in place (or a git worktree of this repo). Do not switch to
  `~/Projects (Code)/dobius-plus/` (older 1.0.x lane checkouts) or side copies
  such as `dobius-plus-redesign`, `dobius-shell-rebrand`, or
  `dobius-parallel-worktrees` unless the user explicitly says to.
- Install builds into the existing local app at `/Applications/Dobius+.app`,
  only through the gated installer, from the repo root:
  `pnpm --dir dobius run build:unpack`, then
  `scripts/install-dobius-gated.sh dobius/dist/mac-arm64/Dobius+.app`.
  Flags, exit codes and rollback are in `../RELEASING.md`.
- Work local-first: build, test, and install on this machine until the app is
  in a good working state. Carson's product repository for this line is
  `aiimitch38-create/dobius-plus`, remote `fork`; `origin` remains the separate
  `statusdigitalmarketing/dobius-plus` upstream. Publish only to the intended
  repository after reaching a stable checkpoint and within authorized scope.
- Before installing, verify with `git rev-parse --show-toplevel` that you are
  in that repo (or one of its worktrees).

## Installed Release Baseline

Before a local release, read the installed app's provenance and preserve its UI/release
commit in the candidate's ancestry. Work in an integration worktree when branches diverge;
do not overwrite existing dirty work. Commit the integrated release before building so
the installer can verify its history. A version bump and `--take-over` are insufficient.
Never automatically add `--allow-history-divergence` to overcome the source-history gate.

Verify the actual running Home and Board interfaces before declaring an install complete,
including both voice character placements. CLI health checks alone cannot detect a UI regression.

## Design System

All UI work — layout, color, typography, spacing, component selection, UX behavior — must follow [`docs/STYLEGUIDE.md`](./docs/STYLEGUIDE.md). Use the tokens defined in `src/renderer/src/assets/main.css` (the canonical source) and the shadcn primitives in `src/renderer/src/components/ui/`. Don't invent new color values, font sizes, or shadow tiers when a documented one already covers the role. When STYLEGUIDE.md is silent, follow the resolution order in its final section.

## Code Comments: Document the "Why", Briefly

When writing or modifying code driven by a design doc or non-obvious constraint, add a comment explaining **why** the code behaves the way it does.

Keep comments short — one or two lines. Capture only the non-obvious reason (safety constraint, compatibility shim, design-doc rule). Don't restate what the code does, narrate the mechanism, cite design-doc sections verbatim, or explain adjacent API choices unless they're the point.

## Lint Rules: Do Not Disable Max Lines

Never add a `max-lines` disable (`eslint-disable max-lines`, `oxlint-disable max-lines`, or line-specific variants). Split the file, extract focused modules, move fixtures/builders into named files, or otherwise reduce the counted lines instead.

## File and Module Naming

Never use vague names like `helpers`, `utils`, `common`, `misc`, or `shared-stuff` for files, folders, or modules. They carry zero info and tend to become dumping grounds. Name files after what they _actually_ contain — prefer the concrete domain concept (e.g. `tab-group-state.ts`, `terminal-orphan-cleanup.ts`) over the generic role (`tabs-helpers.ts`, `terminal-utils.ts`). If you find yourself reaching for `helpers`, the file probably has more than one responsibility and should be split, or there's a better name hiding in the code that describes what the functions operate on.

## Worktree Safety

Always use the primary working directory (the worktree) for all file reads and edits. Never follow absolute paths from subagent results that point to the main repo.

## Cross-Platform Support

Dobius targets macOS, Linux, and Windows. Keep all platform-dependent behavior behind runtime checks:

- **Keyboard shortcuts**: Never hardcode `e.metaKey`. Use a platform check (`navigator.userAgent.includes('Mac')`) to pick `metaKey` on Mac and `ctrlKey` on Linux/Windows. Electron menu accelerators should use `CmdOrCtrl`.
- **Shortcut labels in UI**: Display `⌘` / `⇧` on Mac and `Ctrl+` / `Shift+` on other platforms.
- **File paths**: Use `path.join` or Electron/Node path utilities — never assume `/` or `\`.

## SSH Use Case

All changes must consider the SSH use case. Don't assume local-only execution.

## Git Provider Compatibility

Source-control and review changes must consider GitLab and other supported git providers, not only GitHub. Keep provider-specific behavior behind explicit checks, and avoid GitHub-only naming for generic review concepts.

## GitHub CLI Usage

Be mindful of the user's `gh` CLI API rate limit — batch requests where possible and avoid unnecessary calls. All code, commands, and scripts must be compatible with macOS, Linux, and Windows.
Never commit PR evidence images; attach them to the PR conversation instead (but never use gh-attach).

## Type Declarations: Prefer `.ts` Over `.d.ts`
