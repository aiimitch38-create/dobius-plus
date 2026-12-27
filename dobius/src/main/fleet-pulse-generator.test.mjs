import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildFleetPulse, parseTerminalList } from '../../scripts/fleet-pulse.mjs'

const fixture = JSON.parse(
  readFileSync(new URL('../../scripts/fixtures/fleet-pulse-input.json', import.meta.url), 'utf8')
)

describe('fleet pulse aggregation', () => {
  it('parses CLI terminals and aggregates active, dirty, blocked, and needs-Carson rows', () => {
    const terminals = parseTerminalList(fixture.cli)
    const now = Date.parse('2026-12-26T12:00:00.000Z')
    const pulse = buildFleetPulse({
      terminals,
      repos: fixture.repos,
      statuses: fixture.statuses,
      now
    })

    expect(pulse.summary).toEqual({
      live_count: 2,
      active_codex_workers: 1,
      awaiting_commit_count: 1,
      open_pr_count: 0,
      stalled_or_blocked_count: 2,
      needs_carson_count: 1
    })
    expect(pulse.awaiting_commit[0]).toMatchObject({ project: 'Plutus', branch: 'feature/finished-work' })
    expect(pulse.active_workers.map((worker) => worker.handle)).toEqual([
      'janus-codex-1',
      'verlo-claude-1'
    ])
    expect(pulse.needs_carson[0]).toMatchObject({
      id: 'plutus-worker',
      carson_ask: 'Choose the next client rollout',
      carson_urgency: 'batch'
    })
  })

  it('returns no terminals for a CLI error envelope', () => {
    expect(parseTerminalList({ ok: false, error: { message: 'runtime unavailable' } })).toEqual([])
  })
})
