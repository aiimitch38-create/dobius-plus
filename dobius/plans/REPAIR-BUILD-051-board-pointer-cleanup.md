# Board pointer cleanup

1. Verify card, resize, group and canvas gesture lifetimes and selection drag caching.
2. Route their gesture refs through one board pointer hook that ends on window release,
   cancellation, lost capture, a button-free move, a fresh press, blur and unmount.
   Keep marquee completion exclusive to a real pointer release.
3. Reset the selection drag cache for a new card drag and workspace change when verified.
4. Run full typecheck, targeted gesture/selection tests and changed-file lint; build
   and exercise a sealed Electron copy with a temporary HOME/profile and capture
   Playwright proof. Stop only the test processes; commit named files locally.

The reported release/capture-loss trigger is a hypothesis; reproduce those paths
explicitly without claiming they establish the trigger in Carson's live session.

Verified: the old handlers keep moving after capture loss or an outside release;
the selection cache also reuses the previous card's IDs on a later drag and keeps
snap guides across workspace changes. The shared hook covers card drag/resize,
group drag, pan and marquee; cancellation never commits a partial marquee.

Validation: full `pnpm run typecheck`, targeted Vitest (49 tests), changed-file
lint baseline and E2E build exited 0. Playwright in a temporary HOME/profile
verified real console capture loss, outside release with stopped bubbling,
button-free movement, a fresh independent card drag and canvas pan cleanup.
Proof: `output/playwright/board-pointer-cleanup.png` (repo root); process
cleanup report records no remaining owned processes. No install or push.
