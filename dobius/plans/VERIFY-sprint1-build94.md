# Sprint1 Build94 Verification Receipt

Audited `069baae8..a7625d36`, `plans/REPAIR-qw06.md`, and
`IRIS-REPORT-20261226.md`. Required ancestry is preserved:
`c798d5b69e7c2fbd9d018f75776f8f96a7468a0d` is an ancestor of `HEAD`.

The requested direct Vitest command initially failed on the committed tree:

```text
Error: Failed to resolve import "@/components/ui/tooltip"
Test Files  1 failed (1)
Tests       no tests
exit 1
```

Added `dobius/vitest.config.ts` as a root re-export of the repository test
configuration. This lets the exact requested direct command resolve the
existing `@/` alias. Fix commit: `79473f94`.

The source cross-check also corrected two stale Iris report citations for the
relay's default loopback host from `relay-types.ts:69-70` to `:52-53`
(`a3af74cf`). The checks below were rerun after that correction.

Post-commit checks:

- PASS — `pnpm --dir dobius tc:web`; exit 0. pnpm emitted the engine warning:
  `wanted: {"node":"24"} (current: {"node":"v22.22.3","pnpm":"10.24.0"})`.
- PASS — `pnpm --dir dobius exec vitest run src/renderer/src/components/board/board-chrome/BoardTopBar.test.tsx`:
  `Test Files  1 passed (1)`; `Tests  1 passed (1)`; exit 0.
- PASS — changed-file oxlint via
  `pnpm --dir dobius exec node config/scripts/check-lint-baseline.mjs oxlint --files src/renderer/src/components/board/board-chrome/BoardTopBar.tsx src/renderer/src/components/board/board-chrome/BoardTopBar.test.tsx vitest.config.ts`;
  exit 0, no output.
- PASS — `git diff --check`; no whitespace errors.

Verified stage: **written, tested**. No build or live-app verification was run;
the gated installer was not run.
