export type VertexTaskDispatch = {
  status: 'running' | 'succeeded' | 'failed' | 'dead'
  agentId: string
  agentName: string
  runId?: string
  attempts: number
  /** Main process that holds a 'running' claim. Stamped by the store, never
   *  by the renderer, so a claim whose process died can be told apart from
   *  one another live instance (dev builds share userData) is still running. */
  ownerPid?: number
  ownerSessionId?: string
  /** Window whose dispatcher holds the claim, stamped by main from the IPC
   *  sender, so that window can report which of its claims it still awaits. */
  ownerWebContentsId?: number
  updatedAt: number
  /** Failure summary, surfaced in the UI. Never a stack trace. */
  error?: string
  /** What the run actually billed. Recorded because the budget option is a
   *  trigger rather than a hard ceiling — an observed run billed $0.76
   *  against a $0.50 cap. */
  costUsd?: number | null
  /** The agent's own closing message, shown on the task so there is something
   *  to read besides a status dot. */
  report?: string
}

export type VertexTaskAutoFix = {
  status: 'queued' | 'starting' | 'dispatched' | 'ended' | 'skipped' | 'failed'
  queuedAt: number
  updatedAt: number
  /** Launch identity, written before the workspace is created. */
  repoId?: string
  worktreeName?: string
  startedAt?: number
  worktreeId?: string
  worktreePath?: string
  branch?: string
  agent?: string
  /** Plain-English reason for 'skipped' / 'failed', or a start warning. */
  reason?: string
}

export type VertexTaskProvenance =
  | { channel: 'operator-ui'; at: number }
  | {
      channel: 'process-crash'
      at: number
      reportId: string
      projectId: string
      sourceRevision: string
    }

export type VertexTaskOrigin = {
  kind: 'user' | 'agent' | 'manual'
  name: string
  /** Short source note, never a raw sensitive transcript. */
  note?: string
  createdAt: number
}

/** What main's kitchen manager did with a card Carson marked for it. Only
 * main writes it, and only the operator IPC (vertexTasks:setKitchen) creates
 * it, so an agent or the CLI can never send a card to the kitchen.
 *
 * 'marked'   Carson opted the card in; waiting for the kitchen to be on, the
 *            crew to be running and a free cook
 * 'starting' the card was claimed and its workspace is being created (a start
 *            cut short by a quit is never adopted: it is stopped and blocked)
 * 'cooking'  a cook (a restricted Claude agent) is working in `worktreeId`
 * 'review'   the cook finished; the card was moved to Review for Carson
 * 'blocked'  the cook was stopped after its one restart (see `reason`)
 * 'stopped'  the card was moved or deleted while cooking; the cook was stopped
 * 'failed'   never started (see `reason`); Carson may mark it again */
export type VertexTaskKitchen = {
  status: 'marked' | 'starting' | 'cooking' | 'review' | 'blocked' | 'stopped' | 'failed'
  markedAt: number
  updatedAt: number
  /** The card's text when Carson marked it, copied by main from the stored
   *  card. Every cook prompt (first start and restart) is built from this
   *  copy alone, so a later edit to the card, by an agent or anyone, never
   *  changes what the cook is told. */
  title?: string
  description?: string
  /** The card's project and the one repo it resolved to when Carson marked
   *  it. A cook only ever starts or restarts in this repo; the card's live
   *  projectId is never read again. */
  projectId?: string
  repoId?: string
  /** Written before the workspace is created. */
  worktreeName?: string
  /** When the current attempt started. */
  startedAt?: number
  /** 1 for the first run, 2 after the one restart. Written before a restart. */
  attempt?: number
  worktreeId?: string
  worktreePath?: string
  branch?: string
  /** Plain-English reason for 'blocked' / 'stopped' / 'failed' or a restart. */
  reason?: string
  /** Why the cook is being stopped, while its terminals could not be stopped
   *  yet. The card keeps its slot and the stop is tried again on every pump. */
  stopPending?: string
}
