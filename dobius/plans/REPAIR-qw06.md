# QW06 — Keep Board actions clear of desktop window controls

## Diagnosis

The Board toolbar's right action cluster is positioned 18px from the viewport's
right edge at `top: 17px` in `src/renderer/src/components/board/board-chrome/BoardTopBar.tsx`.
On Windows and Linux, `WindowControls` is fixed to the same top-right corner,
occupies 138px by 36px, and paints at z-index 9999. The two regions overlap both
horizontally and vertically, so native minimize/maximize/close buttons cover the
Board's usage, Skills, Settings, and account actions. `App.tsx` already publishes
`--window-controls-width` as 138px on those platforms and 0px elsewhere.

The defect is in the Board overlay's right inset. Changing saved window bounds
or titlebar height would not remove the overlap and would affect unrelated views.

## Repair

- Position the right Board action cluster at `calc(18px + var(--window-controls-width, 0px))`.
- Leave the macOS inset at 18px because its CSS variable is 0px; preserve the
  existing 18px edge gutter on Windows/Linux after reserving their control strip.
- Add a focused `BoardTopBar` test that asserts the rendered action cluster uses
  the shared custom-window-control inset.

## Verification

- `pnpm --dir dobius tc:web`: passed.
- `pnpm --dir dobius typecheck`: passed (Node and CLI checks followed by web).
- Focused Vitest run for `BoardTopBar`, `relay-server`, and
  `runtime-rpc-mobile-grants`: 171 tests passed.
- Changed-file oxlint and switch-exhaustiveness checks passed.
- Full `pnpm --dir dobius lint` is blocked by 58 file/rule count increases
  against the existing oxlint baseline, all outside the changed files. The
  independent scrollbar and localization gates also report existing violations.
  No lint baselines or unrelated source files were changed.
- No installed application or live daemon was restarted. Packaged visual
  acceptance remains separate from this source-level regression check.

## Rollback

Revert the `BoardTopBar.tsx` inset and remove its focused test. No window-state
or persisted-bound migration is needed.
