import { describe, expect, it } from 'vitest'
import { parseFleetPulseSnapshot } from '../../../../../shared/fleet-pulse'
import { fleetLiveCount } from './fleet-live-count'

const now = Date.parse('2026-12-26T12:00:00.000Z')

describe('fleetLiveCount', () => {
  it('uses the largest fresh source across canvas, all pane statuses, and pulse', () => {
    const pulse = parseFleetPulseSnapshot({
      generated_at: new Date(now - 60_000).toISOString(),
      summary: {
        live_count: 4,
        active_codex_workers: 3,
        awaiting_commit_count: 1,
        open_pr_count: 2,
        stalled_or_blocked_count: 0,
        needs_carson_count: 0
      }
    })
    expect(
      fleetLiveCount({
        focusedCanvasLiveCount: 2,
        agentStatusByPaneKey: {
          'tab-one:0': { state: 'working', updatedAt: now - 1_000 },
          'tab-two:0': { state: 'waiting', updatedAt: now - 1_000 },
          'tab-three:0': { state: 'blocked', updatedAt: now - 1_000 },
          'tab-four:0': { state: 'done', updatedAt: now - 1_000 },
          'tab-old:0': { state: 'working', updatedAt: now - 31 * 60_000 }
        } as never,
        pulse,
        now,
        statusStaleAfterMs: 30 * 60_000
      })
    ).toBe(4)
  })

  it('falls back to fresh app statuses, keeps the old canvas count, and ignores stale pulse data', () => {
    const stalePulse = parseFleetPulseSnapshot({
      generated_at: new Date(now - 11 * 60_000).toISOString(),
      summary: {
        live_count: 0,
        active_codex_workers: 0,
        awaiting_commit_count: 0,
        open_pr_count: 0,
        stalled_or_blocked_count: 0,
        needs_carson_count: 0
      }
    })
    expect(
      fleetLiveCount({
        focusedCanvasLiveCount: 3,
        agentStatusByPaneKey: {
          'tab-one:0': { state: 'working', updatedAt: now - 1_000 },
          'tab-two:0': { state: 'blocked', updatedAt: now - 1_000 }
        } as never,
        pulse: stalePulse,
        now,
        statusStaleAfterMs: 30 * 60_000
      })
    ).toBe(3)
  })

  it('rejects invalid pulse snapshots and still counts fresh app statuses', () => {
    expect(parseFleetPulseSnapshot({ generated_at: 'bad', summary: { live_count: 80 } })).toBeNull()
    expect(
      fleetLiveCount({
        focusedCanvasLiveCount: 0,
        agentStatusByPaneKey: {
          'tab-one:0': { state: 'working', updatedAt: now - 1_000 }
        } as never,
        pulse: null,
        now,
        statusStaleAfterMs: 30 * 60_000
      })
    ).toBe(1)
  })
})
