// The conductor's tracked jobs for the live voice's standing instructions
// (7.13). Only a speakable name and a fixed status leave here: never a
// terminal title or anything an agent wrote.
import { speakableName } from '../../shared/conductor-speech'
import type {
  ConductorDeps,
  ConductorJob,
  ConductorStaleJob,
  Tracked
} from './adam-conductor-types'

export const CONDUCTOR_JOBS_MAX = 8

function statusOf(entry: Tracked): ConductorJob['status'] {
  if (entry.askedAt !== null) {
    return 'needs-carson'
  }
  return entry.sawWorking ? 'working' : 'sent'
}

/**
 * Jobs waiting for Carson first, then the newest, at most CONDUCTOR_JOBS_MAX.
 * Why waiting first: an old blocker must not fall off the end of the list.
 */
export async function conductorJobs(
  tracked: Iterable<Tracked>,
  identify: ConductorDeps['identify'],
  max = CONDUCTOR_JOBS_MAX
): Promise<ConductorJob[]> {
  const waiting = (entry: Tracked): number => (statusOf(entry) === 'needs-carson' ? 0 : 1)
  const newest = [...tracked]
    .toSorted((a, b) => waiting(a) - waiting(b) || b.sentAt - a.sentAt)
    .slice(0, max)
  return Promise.all(
    newest.map(async (entry) => {
      const identity = await identify(entry.handle).catch(() => null)
      return {
        name: speakableName(identity?.agentName, identity?.project),
        status: statusOf(entry)
      }
    })
  )
}

/** Each job's waiting and working clocks, for the stale alerts (adam-stale-watch.ts). */
export function conductorStaleJobs(tracked: Iterable<Tracked>): ConductorStaleJob[] {
  return [...tracked].map((entry) => ({
    id: entry.id,
    handle: entry.handle,
    needsYouSince: entry.lastStatus === 'working' ? null : entry.askedAt,
    workingSince: entry.lastStatus === 'working' ? entry.workingSince : null,
    sentAt: entry.sentAt
  }))
}
