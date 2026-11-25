# TASK card-watch: ADAM notices stalled Kanban cards

**What.** A main-process watcher that checks the Kanban every minute and flags three kinds of stalled card:
1. *Unclaimed*: in To Do, assigned to an agent, lead (Hermes profile) or console, nobody holding it, untouched for 30+ minutes.
2. *Silent*: In Progress with a lease whose last heartbeat is 30+ minutes old.
3. *Blocked*: in Blocked (waiting on Carson) for 30+ minutes.
Each stall alerts once (per card, condition and stall start). Carson gets a row in ADAM's thread plus a Mac notification. ADAM gets one batched nudge (card ids and conditions only, never card text) when he is free, at most every 10 minutes, so he can "fix small, ask big".

**Why.** Carson, 2026-11-24: ADAM should be "always watching... work not being done". Existing stale alerts cover only terminals ADAM tracks, not cards. 5 lead cards and Watson's agent card have sat in To Do since Nov 22-23 with no alert.

**Reuse.** adam-speaks-up-wiring.ts (thread row, notification, ADAM ask, settings), vertexTaskStore.list(), speaks-up `reminderMinutes` (default 30, Carson's "30 minutes") and `tapOnShoulder` switch. No new settings or UI.

**Test.** adam-card-watch.test.ts: each condition fires after the threshold and not before; fires once; re-fires after a new stall; human/backlog/review cards ignored; nudge holds no card titles; nudge waits while ADAM is busy and is rate-limited.

**Risks.** First run alerts on today's 6 stale cards at once (batched into one nudge). ADAM may start leads on them (allowed by Carson 2026-11-24; spends tokens). Card titles are untrusted: never sent to the model.

**Estimate.** ~150 lines + tests.
