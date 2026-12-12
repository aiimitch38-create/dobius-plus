# Quick-win integration audit — December 12, 2026

## Scope and release state

Five selected repairs were reviewed and integrated on `integration/dobius-current`,
starting at `381b7b67` and preserving installed build93 / `c798d5b6` ancestry.
The production application remains 2.4.8 build93. Source integration is not an
installation or packaged-UI acceptance receipt. The priority monitor is a separate
local service; its narrow repair was deployed and that service alone reloaded.

This is an implementation review and focused regression audit by the implementing
agent. It is not an independent reviewer signoff or a complete application audit.
Raw local receipts, commands, hashes and monitor rollback copies are retained in
the BUGS workspace under `outputs/quick-wins-20261212/`.

## Repairs and review findings

### QW01 — Interrupted Board pointer gestures

Carried forward `315a9988`: cards, resize handles, groups, panning and marquee
selection now clear gesture state on capture loss, cancellation, outside release,
button-free movement, a fresh press and window blur. New selection/workspace
changes discard stale drag IDs and snap offsets. Cancelled marquees do not commit
partial selection; unrelated pointer releases do not end another pointer's drag.

Review improvement: the old candidate installed six window listeners for every
gesture hook. `board-pointer-events.ts` now shares one six-listener set and removes
it when the last subscriber unmounts. The 100-subscriber regression verifies
bounded native listener registration and correct pointer targeting.

Verification: fresh pointer/selection tests and neighboring card, marquee and
context-menu tests pass. Actual packaged interrupted-drag acceptance remains open.

### QW02 — Web-tile reload aborts

Carried forward `a724e729`: Chromium `ERR_ABORTED` (-3), representing superseded
navigation, does not cover a replacement page with the load-error overlay. Real
load failures still show the error. Existing session isolation, popup limits,
guest registration, focus behavior and guest lifetime regressions pass.

The lint gate exposed an oversized existing component. Navigation, viewport
rendering, popup creation, partition selection and device-frame calculations were
separated by responsibility, preserving the existing DOM/styles and public
exports. No max-lines suppression or lint-baseline increase was introduced.

Verification: WebTileCard and adjacent web-domain suites pass after extraction.
The original report that a tile disappears is not proven fixed by the reload
guard. Real Electron webview reload acceptance remains open.

### QW03 — Optional priority-monitor listener

Canonical service source is under `scripts/terminal-priority/` at the repo root.
The live copy is under `~/Library/Application Support/dobius-priority/`.
Only lsof exit1 with empty stdout/stderr and no kill/signal is accepted as a
healthy empty optional-listener result. Diagnostics, partial results, other exit
codes, missing executables and timeouts still fail discovery.

The live process-protection policy is byte-for-byte unchanged from the saved
original. In particular, absent Metro protection evidence can still make the
policy skip priority changes. This repairs discovery; it does not weaken process
identity/protection or guarantee priority mutations in every environment.

Verification: 11 Node tests pass, including full snapshot completion without the
listener and retained fail-closed policy. A real `--once --dry-run` exits0 without
priority mutations. The patched main module and new listener module were deployed
after original-file hash checks; launchd kickstart succeeds and the service is
running. Only this supervisor was restarted; the Dobius application was not.

Rollback: restore the main module from the local `monitor-before/` backup and
reload the same `com.verlosolutions.dobius.priority` launch agent. The new helper
is inert when the old main module no longer imports it. Keep `applied.json`, live
sessions and the unchanged policy intact.

### QW04 — Rapid-zoom terminal preservation

Carried forward the stronger regression from `627b21d4`; production StablePortal
repair `7d30843e` was already in the baseline and remains intact. Two tests verify
one mounted pane through repeated live/glance transitions and demonstrate that
the old portal-or-bare control remounts. This is component lifetime coverage,
not a claim that actual PTY sessions were exercised in a packaged app.

### QW05 — Git discovery cache and failure authority

Carried forward `176055d0`, `45977671` and `54e1a2c9`. Successful slow scans receive
their short TTL from completion. Failed, timed-out or ambiguous-empty scans keep
the original retry boundary. Strict discovery errors remain distinguishable from
genuine empty lists and cannot prune lineage as an authoritative deletion.
Strict/lenient in-flight scans have separate keys; generation invalidation and
caller-owned cancellation remain distinct.

Review improvement: the repo wrapper also forwards a standalone AbortSignal,
without requiring WSL or strict mode. New tests cover forwarding and strict
failure propagation. Existing folder and remote routing are retained.

Verification: 26 selected runtime tests pass; 574 unrelated cases in that file
were skipped. A controlled 1,500ms successful scan serves 100 further polls in
the following second with one Git scan, then refreshes at expiry. Git/helper
regressions pass. This is controlled cache-reuse evidence, not a production
scan-rate benchmark. Poller consolidation and real SSH/performance acceptance
remain outside this narrow repair.

## Verification summary

- 125 component/Git/helper tests pass across 11 files.
- 26 selected runtime tests pass; 574 unrelated runtime cases skipped.
- 11 priority-monitor tests pass.
- 30 web-tile/domain tests pass after component extraction; 12 overlap the first
  group, so the total is 180 distinct focused test cases, not 192.
- Changed application files pass the repository's oxlint baseline gate without
  increasing the baseline. Diff whitespace checks pass.
- Full Node and CLI typechecks pass with a 2GiB Go soft limit. A scoped frontend
  typecheck of every changed renderer file and its transitive imports also passes.
- The full frontend project typecheck remains unverified: bounded runs timed out
  without diagnostics, including a 120-second attempt with a 3GiB Go soft limit.
  That timeout is not a pass. Initial 384MiB runs also timed out; all attempts and
  the scoped frontend configuration are retained in the local receipts.
- No full build, packaging, native rebuild or application installation occurred.
  Disk reserve was only a few hundred MiB during this audit.

## QW06 — Newly reported usable-window/layout issue

Carson supplied screenshots showing an app/window sizing concern and a partly
obscured Board toolbar. The black notch bar is explicitly excluded from scope.
Screenshots and hashes are saved in the private local receipts.

A read-only Accessibility observation found a normal window at position
(221,33), size1249x853, with AXFullScreen=false. That is one observation, not a
reproduction of a maximize/full-screen defect. Current native window creation
preserves valid saved bounds and uses the display work area for first launch;
the renderer root fills its viewport. Reproduce the toolbar/native-chrome overlap
and establish intended window mode before changing bounds or titlebar insets.
No speculative sizing patch or notch-bar change was applied.

## Release acceptance still required

Complete full frontend project typechecking, isolated build and package validation, actual
Home/Board/voice preservation, interrupted dragging and marquee selection,
Electron webview reload/error behavior, rapid zoom with live PTYs, and a matched
production discovery workload. Preserve the production/dev/profile boundaries.
Release through the existing gated installer only after its space, provenance,
session-preservation and rollback requirements pass.
