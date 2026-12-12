# Session continuity: local candidate

Fox, 2026-12-11 America/Chicago. Local source only; no installation or live acceptance.

## Source and existing work

FEATURES-HUB's root is the legacy 1.0.81 checkout at `92c65ad7`, not the
card-based application in Carson's report. This candidate is an isolated git
worktree under FEATURES-HUB's `outputs/session-continuity/candidate`, branch
`fix/fox-session-continuity-20261211`, based on workstation source `0e1a95f5`
(2.4.8). The legacy checkout and Heather's candidate are untouched.

Read the project instructions, VISION, session CLI evidence, hibernation repair
plan, quit/live checkpoint tests, PTY restore/claim code and prior session bug
receipts. Existing exact hook IDs, trusted resume owners, single-consumer claims,
hibernation acknowledgement and daemon snapshot/cold restore already exist.
This change extends those paths; it adds no scheduler or provider-history guess.

## Proven causes

1. `setAgentStatus` erased the recovery checkpoint on every `done` event, and
   quit capture skipped `done`. In this model, `done` also means a completed
   turn with the interactive agent still open at its prompt. The exact thread
   and launch options were therefore lost before reopen. Main also rejected
   an otherwise exact resume owner simply because its last hook said `done`.
2. The startup sweep treated a hidden original pane, or one without its PTY
   binding, as permission to create a new tab from a quit/live checkpoint.
   That separates the conversation from its original Board card and can race
   the original pane's surviving-session reattach.
3. Explicit command exit removed visible status/launch data but left its
   recovery authorization behind. A later reopen could revive stopped work.

Before-fix fixtures observed three failures in the checkpoint/stop suite and
two failures in the hidden-pane suite. These establish source defects; they do
not establish that macOS itself killed Carson's particular processes.

## Resulting behavior

- Normal idle completion retains recovery only with exact pane, tab, project,
  provider session, PTY generation, launch token and local/SSH authority proof.
  Interrupted sessions and exited/dismissed commands revoke authorization.
- Quit/live records remain owned by their original pane even when hidden. The
  startup sweep cannot move them into another tab or choose a newer alias.
  Existing explicit worktree-sleep recovery remains separately supported.
- The pane keeps the daemon's atomic create-or-attach path: a surviving PTY
  supplies its live snapshot; only a missing PTY may use a claimed exact resume.
  A newer idle status for another thread also vetoes stale recovery.
- Cold resume uses captured launch options. Missing options do not import
  current command, environment or bypass defaults from Settings.
  An invalid exact resume retains evidence instead of starting a substitute
  agent. The existing Board Ask-first choice remains in place.
- Main refuses a duplicate while another live PTY owns that provider/thread
  under the same authority, including a TUI whose last turn is `done`. Board
  filtering matches provider, session key/id, worktree and tab rather than ID
  alone, so an idle surviving conversation is not offered as a second resume.
- No old prompt is submitted. Tests retain the same card/tab, queued draft and
  editor drafts, and round-trip the idle checkpoint through the persisted
  workspace schema. Existing spawn-acknowledgement and claim retry tests remain.

## Validation and receipts

All commands use installed dependencies and `--maxWorkers=1`, with Electron,
PTYs and IPC mocked where needed. No real agent/provider task is launched.
The evidence directory is FEATURES-HUB's `outputs/session-continuity`.

- `repro-before.log`: checkpoint retention and explicit-stop failure receipts.
- `hidden-pane-before.log`: quit/live records incorrectly created replacement tabs.
- `regressions-final.log`: checkpoint, manual sleep, Board registry, wake repaint,
  editor drafts and main claim state-machine suites.
- `ownership-final.log`: original-pane ownership, activation/replay protection,
  hidden newer aliases and persisted idle checkpoint round-trip.
- `transport-final.log`: separate sleep/wake and reopen fixtures, warm snapshot
  preference, exact cold restore, SSH expiry, WSL quoting, interruption and
  identity mismatch refusals. Selected tests only; skips are reported by Vitest.
- `ipc-final.log`: main-process exact-owner claims, idle duplicate refusal,
  interruption refusal and spawn target binding. Selected tests only.
- `daemon-final.log`: real adapter/server fixtures on temporary sockets with
  mock subprocesses; warm reattach wins, and cold restore handles lost/hibernated
  PTYs without touching live terminals.
- `lint.log`, `checked-files.txt`: focused lint and checked source/test files.

The final delivery receipt outside this worktree records the commit and final
test counts. No full build/package or full-project typecheck is claimed.

## Remaining gaps

- Physical Mac sleep/wake, actual app reopen, renderer UI acceptance and real
  Claude/Codex CLI resume have not been run: live terminals/app were preserved.
- Already-stranded records without exact provider/owner proof remain manual
  recovery cases. Unsupported providers (including Hermes in this resume
  contract) are not mapped to a guessed latest session.
- Read-only inspection confirms local Hermes supports `--resume`, but Dobius
  still drops its provider ID and normalizes both turn completion and session
  finalization to `done`. This candidate does not enable a new provider without
  a tested capture/exit contract or change the installed Hermes runtime.
- A missing saved PTY/leaf binding is kept for recovery, not inferred or moved
  to another card. Lost input held only inside a dead provider process cannot
  be reconstructed by these changes; surviving PTYs and application drafts
  are preserved.
- Evidence covers main's known live PTYs and the existing per-session claim
  boundary. Discovery of an unrelated external CLI process outside Dobius is
  not added here. Native process death/network loss as Carson experienced it
  requires later runtime evidence.
- No subagent review was started; no free-slot grant was received. Self-review
  and focused fixtures are the available local evidence.

No live terminals were closed, no app restarted, no dependencies installed,
no build installed/published, no live settings/permissions changed and no Loops
implementation edited.
