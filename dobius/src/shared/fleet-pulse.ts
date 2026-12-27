export type FleetPulseSummary = {
  live_count: number
  active_codex_workers: number
  awaiting_commit_count: number
  open_pr_count: number
  stalled_or_blocked_count: number
  needs_carson_count: number
  system_error_count: number
}

export type FleetPulseWorker = {
  handle: string
  title: string
  worktreePath: string | null
}

export type FleetPulseError = {
  id: string
  project: string
  service: string
  severity: string
  summary: string
  auto_recovered: boolean
  strike_hint: number | null
}

export type FleetPulseHardware = {
  cpu_load_1m: number | null
  cpu_cores: number | null
  gpu_utilization_pct: number | null
  memory_free_pct: number | null
  memory_pressure: string | null
  disk_free_gib: number | null
}

export type FleetPulseAdmission = {
  status: 'green' | 'yellow' | 'red'
  recommended_max_heavy_jobs: number
  queue_heavy_work: boolean
  reasons: string[]
}

export type FleetPulseSnapshot = {
  generated_at: string
  summary: FleetPulseSummary
  active_workers: FleetPulseWorker[]
  system_errors: FleetPulseError[]
  hardware: FleetPulseHardware | null
  admission: FleetPulseAdmission | null
}

const SUMMARY_KEYS = [
  'live_count',
  'active_codex_workers',
  'awaiting_commit_count',
  'open_pr_count',
  'stalled_or_blocked_count',
  'needs_carson_count'
] as const

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
}

function parseWorkers(value: unknown): FleetPulseWorker[] {
  if (!Array.isArray(value)) {
    return []
  }
  return value.flatMap((item) => {
    const record = asRecord(item)
    if (!record) {
      return []
    }
    return [
      {
        handle: typeof record.handle === 'string' ? record.handle : '',
        title: typeof record.title === 'string' ? record.title : '',
        worktreePath: typeof record.worktreePath === 'string' ? record.worktreePath : null
      }
    ]
  })
}

function parseErrors(value: unknown): FleetPulseError[] {
  if (!Array.isArray(value)) {
    return []
  }
  return value.flatMap((item) => {
    const record = asRecord(item)
    if (!record || typeof record.summary !== 'string') {
      return []
    }
    return [
      {
        id: typeof record.id === 'string' ? record.id : '',
        project: typeof record.project === 'string' ? record.project : '',
        service: typeof record.service === 'string' ? record.service : '',
        severity: typeof record.severity === 'string' ? record.severity : '',
        summary: record.summary,
        auto_recovered: record.auto_recovered === true,
        strike_hint: typeof record.strike_hint === 'number' ? record.strike_hint : null
      }
    ]
  })
}

function parseHardware(value: unknown): FleetPulseHardware | null {
  const record = asRecord(value)
  if (!record) {
    return null
  }
  const cpu = asRecord(record.cpu)
  const gpu = asRecord(record.gpu)
  const memory = asRecord(record.memory)
  const disk = asRecord(record.disk)
  const num = (input: unknown): number | null => (typeof input === 'number' && Number.isFinite(input) ? input : null)
  return {
    cpu_load_1m: num(cpu?.load_1m),
    cpu_cores: num(cpu?.cores),
    gpu_utilization_pct: num(gpu?.utilization_pct),
    memory_free_pct: num(memory?.free_pct),
    memory_pressure: typeof memory?.pressure === 'string' ? memory.pressure : null,
    disk_free_gib: num(disk?.free_gib)
  }
}

function parseAdmission(value: unknown): FleetPulseAdmission | null {
  const record = asRecord(value)
  if (!record) {
    return null
  }
  const status = record.status
  if (status !== 'green' && status !== 'yellow' && status !== 'red') {
    return null
  }
  return {
    status,
    recommended_max_heavy_jobs: isCount(record.recommended_max_heavy_jobs) ? record.recommended_max_heavy_jobs : 0,
    queue_heavy_work: record.queue_heavy_work === true,
    reasons: Array.isArray(record.reasons) ? record.reasons.filter((item): item is string => typeof item === 'string') : []
  }
}

/** Validate the untrusted pulse file before it crosses IPC into the renderer. */
export function parseFleetPulseSnapshot(value: unknown): FleetPulseSnapshot | null {
  const record = asRecord(value)
  if (!record) {
    return null
  }
  if (typeof record.generated_at !== 'string' || !Number.isFinite(Date.parse(record.generated_at))) {
    return null
  }
  const rawSummary = asRecord(record.summary)
  if (!rawSummary) {
    return null
  }
  const summary = { system_error_count: 0 } as FleetPulseSummary
  for (const key of SUMMARY_KEYS) {
    const count = rawSummary[key]
    if (!isCount(count)) {
      return null
    }
    summary[key] = count
  }
  if (rawSummary.system_error_count !== undefined) {
    if (!isCount(rawSummary.system_error_count)) {
      return null
    }
    summary.system_error_count = rawSummary.system_error_count
  }
  return {
    generated_at: record.generated_at,
    summary,
    active_workers: parseWorkers(record.active_workers),
    system_errors: parseErrors(record.system_errors),
    hardware: parseHardware(record.hardware),
    admission: parseAdmission(record.admission)
  }
}

export function fleetPulseTooltip(snapshot: FleetPulseSnapshot | null): string {
  if (!snapshot) {
    return 'Fleet pulse unavailable'
  }
  const lines = [`${snapshot.summary.live_count} live across the fleet`]
  const admission = snapshot.admission
  if (admission) {
    lines.push(`Headroom: ${admission.status}`)
  }
  const hardware = snapshot.hardware
  if (hardware) {
    const bits = [
      hardware.cpu_load_1m !== null ? `CPU load ${hardware.cpu_load_1m}` : null,
      hardware.gpu_utilization_pct !== null ? `GPU ${hardware.gpu_utilization_pct}%` : null,
      hardware.memory_free_pct !== null ? `memory ${hardware.memory_free_pct}% free` : null,
      hardware.disk_free_gib !== null ? `disk ${hardware.disk_free_gib} GiB free` : null
    ].filter((item): item is string => item !== null)
    if (bits.length > 0) {
      lines.push(bits.join(' · '))
    }
  }
  if (admission?.reasons.length) {
    lines.push(...admission.reasons.slice(0, 3))
  }
  const workers = snapshot.active_workers.slice(0, 6)
  if (workers.length > 0) {
    lines.push('Workers:')
    for (const worker of workers) {
      lines.push(`- ${worker.title || worker.handle}`)
    }
  }
  const errors = snapshot.system_errors.filter((error) => !error.auto_recovered).slice(0, 4)
  if (snapshot.summary.system_error_count > 0 || errors.length > 0) {
    lines.push(`System errors: ${snapshot.summary.system_error_count}`)
    for (const error of errors) {
      lines.push(`- ${error.summary}`)
    }
  }
  return lines.join('\n')
}
