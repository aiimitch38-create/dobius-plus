import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, appendFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const GIB = 1024 * 1024 * 1024
const WEDGED_AFTER_MS = 15 * 60 * 1000
const STRIKE_GAP_MS = 60 * 1000

function runQuick(command, args, timeoutMs = 1500) {
  return execFileSync(command, args, {
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 2 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe']
  })
}

export function parseDfK(output) {
  const lines = String(output).trim().split(/\r?\n/).filter(Boolean)
  const row = lines.at(-1) ?? ''
  const cols = row.trim().split(/\s+/)
  const totalK = Number(cols[1])
  const availK = Number(cols[3])
  if (!Number.isFinite(totalK) || !Number.isFinite(availK)) {
    return null
  }
  return {
    free_bytes: availK * 1024,
    total_bytes: totalK * 1024,
    free_gib: Math.round((availK * 1024 / GIB) * 100) / 100
  }
}

export function parseMemoryPressure(output) {
  const match = String(output).match(/System-wide memory free percentage:\s*(\d+)%/i)
  if (!match) {
    return { free_pct: null, pressure: null }
  }
  const free = Number(match[1])
  const pressure = free < 10 ? 'critical' : free < 20 ? 'warn' : 'normal'
  return { free_pct: free, pressure }
}

export function parseGpuUtilization(output) {
  const matches = [...String(output).matchAll(/"Device Utilization %"\s*=\s*(\d+)/g)]
  if (matches.length === 0) {
    return { utilization_pct: null, available: false }
  }
  const values = matches.map((m) => Number(m[1])).filter((n) => Number.isFinite(n))
  if (values.length === 0) {
    return { utilization_pct: null, available: false }
  }
  return { utilization_pct: Math.max(...values), available: true }
}

export function sampleHardware({ now = Date.now(), runner = runQuick } = {}) {
  const cores = os.cpus()?.length || 1
  const [load1, load5] = os.loadavg()
  const hardware = {
    sampled_at: new Date(now).toISOString(),
    cpu: {
      load_1m: Math.round(load1 * 100) / 100,
      load_5m: Math.round(load5 * 100) / 100,
      cores,
      load_per_core: Math.round((load1 / cores) * 100) / 100
    },
    gpu: { utilization_pct: null, available: false },
    memory: { free_pct: null, pressure: null },
    disk: { free_bytes: null, total_bytes: null, free_gib: null }
  }
  try {
    hardware.gpu = parseGpuUtilization(runner('ioreg', ['-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator'], 1200))
  } catch {
    hardware.gpu = { utilization_pct: null, available: false }
  }
  try {
    hardware.memory = parseMemoryPressure(runner('memory_pressure', [], 1500))
  } catch {
    try {
      const vm = runner('vm_stat', [], 1000)
      const pageSize = Number((vm.match(/page size of (\d+) bytes/) || [])[1] || 16384)
      const freePages = Number((vm.match(/Pages free:\s+(\d+)/) || [])[1])
      const total = os.totalmem()
      if (Number.isFinite(freePages) && total > 0) {
        const freePct = Math.round((freePages * pageSize / total) * 100)
        hardware.memory = {
          free_pct: freePct,
          pressure: freePct < 10 ? 'critical' : freePct < 20 ? 'warn' : 'normal'
        }
      }
    } catch {
      // Leave memory unknown; admission treats unknown as non-blocking.
    }
  }
  try {
    hardware.disk = parseDfK(runner('df', ['-k', '/System/Volumes/Data'], 1000)) || hardware.disk
  } catch {
    try {
      hardware.disk = parseDfK(runner('df', ['-k', '/'], 1000)) || hardware.disk
    } catch {
      // Disk stays unknown.
    }
  }
  return hardware
}

/**
 * Admission gate for heavy builds/renders.
 * red: disk < 3 GiB, memory critical, or 1m load >= 2x cores
 * yellow: disk < 10 GiB, memory warn, or 1m load >= 1x cores
 * green: otherwise
 */
export function admissionGate(hardware) {
  const reasons = []
  let status = 'green'
  const bump = (next, reason) => {
    reasons.push(reason)
    if (next === 'red' || (next === 'yellow' && status === 'green')) {
      status = next
    }
  }
  const freeGib = hardware?.disk?.free_gib
  if (typeof freeGib === 'number') {
    if (freeGib < 3) {
      bump('red', `disk free ${  freeGib  } GiB is under 3 GiB`)
    } else if (freeGib < 10) {
      bump('yellow', `disk free ${  freeGib  } GiB is under 10 GiB`)
    }
  }
  const pressure = hardware?.memory?.pressure
  if (pressure === 'critical') {
    bump('red', `memory pressure critical (${  hardware.memory.free_pct  }% free)`)
  } else if (pressure === 'warn') {
    bump('yellow', `memory pressure warn (${  hardware.memory.free_pct  }% free)`)
  }
  const loadPerCore = hardware?.cpu?.load_per_core
  if (typeof loadPerCore === 'number') {
    if (loadPerCore >= 2) {
      bump('red', `CPU load ${  hardware.cpu.load_1m  } is at least 2x ${  hardware.cpu.cores  } cores`)
    } else if (loadPerCore >= 1) {
      bump('yellow', `CPU load ${  hardware.cpu.load_1m  } is at least 1x ${  hardware.cpu.cores  } cores`)
    }
  }
  const recommended = status === 'green' ? 3 : status === 'yellow' ? 1 : 0
  return {
    status,
    recommended_max_heavy_jobs: recommended,
    queue_heavy_work: status !== 'green',
    reasons
  }
}

function slug(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48) || 'error'
}

function eventId(fingerprint, detectedAt) {
  const stamp = detectedAt.replace(/[:.]/g, '-')
  return `${stamp  }-${  slug(fingerprint)}`
}

const FAILURE_RE = /\b(?:exit(?:ed)?(?: with)?(?: code)?\s*[1-9]\d*|non-?zero|build failed|deploy(?:ment)? failed|failed build|failed deploy)\b/i
const DEPLOY_RE = /\bdeploy/i
const BUILD_RE = /\bbuild/i

export function detectSystemErrors({ terminals = [], statuses = [], scanErrors = [], daemon = null, now = Date.now() } = {}) {
  const detectedAt = new Date(now).toISOString()
  const found = []
  const push = (partial) => {
    const fingerprint = partial.fingerprint
    found.push({
      fingerprint,
      id: eventId(fingerprint, detectedAt),
      detected_at: detectedAt,
      project: partial.project || 'Dobius',
      service: partial.service,
      severity: partial.severity,
      high_risk: Boolean(partial.high_risk),
      summary: partial.summary,
      details: partial.details || '',
      log_path: partial.log_path ?? null,
      error_file: null,
      auto_recovered: Boolean(partial.auto_recovered),
      strike_hint: null
    })
  }

  if (daemon?.unreachable) {
    push({
      fingerprint: 'daemon-unreachable',
      project: 'Dobius',
      service: 'daemon',
      severity: 'high',
      high_risk: true,
      summary: 'Dobius+ runtime is not reachable',
      details: daemon.detail || 'dobius status reported runtime unreachable',
      auto_recovered: Boolean(daemon.auto_recovered)
    })
  }

  for (const scanError of scanErrors) {
    const text = String(scanError)
    if (/terminal list/i.test(text)) {
      push({
        fingerprint: 'daemon-terminal-list',
        project: 'Dobius',
        service: 'daemon',
        severity: 'medium',
        high_risk: false,
        summary: 'Dobius+ terminal list failed',
        details: text.slice(0, 400),
        auto_recovered: /recovered/i.test(text)
      })
    }
  }

  for (const terminal of terminals) {
    const title = String(terminal.title || terminal.name || '')
    const preview = String(terminal.preview || '')
    const text = `${title  } ${  preview}`
    const project = path.basename(String(terminal.worktreePath || '')) || 'unknown'
    if (FAILURE_RE.test(text)) {
      const service = DEPLOY_RE.test(text) ? 'deploy' : BUILD_RE.test(text) ? 'build' : 'exit'
      push({
        fingerprint: `${service  }-${  project  }-${  slug(title || preview).slice(0, 24)}`,
        project,
        service,
        severity: service === 'deploy' ? 'high' : 'medium',
        high_risk: service === 'deploy',
        summary: `${service  } failure in ${  project}`,
        details: text.slice(0, 400)
      })
    }
    const lastOutputAt = typeof terminal.lastOutputAt === 'number' ? terminal.lastOutputAt : Date.parse(terminal.lastOutputAt)
    const spinner = /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/.test(title)
    if (
      terminal.connected !== false &&
      spinner &&
      Number.isFinite(lastOutputAt) &&
      now - lastOutputAt > WEDGED_AFTER_MS
    ) {
      push({
        fingerprint: `worker-wedged-${  project  }-${  slug(title).slice(0, 24)}`,
        project,
        service: 'worker',
        severity: 'medium',
        high_risk: false,
        summary: `Wedged worker in ${  project}`,
        details: `${title  } has a spinner but no output for ${  Math.round((now - lastOutputAt) / 60000)  } min`
      })
    }
  }

  for (const status of statuses) {
    if (status.status === 'error') {
      push({
        fingerprint: `status-error-${  status.id}`,
        project: status.project || status.id,
        service: 'worker',
        severity: 'medium',
        high_risk: false,
        summary: `${status.id  } reported status error`,
        details: status.currentTask || ''
      })
    }
  }

  const unique = new Map()
  for (const item of found) {
    if (!unique.has(item.fingerprint)) {
      unique.set(item.fingerprint, item)
    }
  }
  return [...unique.values()]
}

function readJson(filePath, fallback) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return fallback
  }
}

function writeAtomic(filePath, value) {
  mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath  }.${  process.pid  }.${  Date.now()  }.tmp`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)  }\n`, 'utf8')
  renameSync(tmp, filePath)
}

export function recordSystemErrors({ projectsRoot, errors, now = Date.now() }) {
  const errorsDir = path.join(projectsRoot, '_ops', 'live', 'errors')
  const strikesPath = path.join(errorsDir, 'strikes.json')
  const incidentPath = path.join(projectsRoot, '_ops', 'INCIDENT-LOG.md')
  mkdirSync(errorsDir, { recursive: true })
  const strikes = readJson(strikesPath, {})
  const recorded = []

  for (const error of errors) {
    const prev = strikes[error.fingerprint] || { strikes: 0, last_seen_ms: 0 }
    const elapsed = now - (prev.last_seen_ms || 0)
    const strikesNow = prev.strikes === 0 ? 1 : elapsed >= STRIKE_GAP_MS ? Math.min(3, prev.strikes + 1) : prev.strikes
    const isNew = prev.strikes === 0
    const strikeChanged = strikesNow !== prev.strikes
    const event = {
      ...error,
      strike_hint: strikesNow,
      needs_carson: strikesNow >= 3 || error.high_risk,
      carson_urgency: strikesNow >= 3 || error.high_risk ? 'urgent' : null
    }
    if (isNew || strikeChanged) {
      const errorFile = path.join(errorsDir, `${event.id  }-strike${  strikesNow  }.json`)
      event.error_file = errorFile
      writeAtomic(errorFile, {
        id: event.id,
        detected_at: event.detected_at,
        project: event.project,
        service: event.service,
        severity: event.severity,
        high_risk: event.high_risk,
        summary: event.summary,
        details: event.details,
        log_path: event.log_path,
        error_file: errorFile,
        auto_recovered: event.auto_recovered,
        strike_hint: strikesNow
      })
      mkdirSync(path.dirname(incidentPath), { recursive: true })
      if (!existsSync(incidentPath)) {
        writeFileSync(incidentPath, '# Incident Log\n\n', 'utf8')
      }
      const escalation = strikesNow >= 3 || event.high_risk ? ' escalate' : ''
      appendFileSync(
        incidentPath,
        `- ${  event.detected_at  } [${  event.service  }] ${  event.project  }: ${  event.summary 
          } (strike ${  strikesNow  }/3${  event.auto_recovered ? ', auto-recovered' : ''  }${escalation  })\n`,
        'utf8'
      )
    } else {
      event.error_file = prev.error_file || null
    }
    strikes[error.fingerprint] = {
      strikes: strikesNow,
      last_seen_ms: now,
      summary: error.summary,
      project: error.project,
      error_file: event.error_file
    }
    recorded.push(event)
  }
  writeAtomic(strikesPath, strikes)
  return recorded
}

export function loadWebhookConfig({ env = process.env, home = os.homedir() } = {}) {
  let url = env.DOBIUS_PULSE_WEBHOOK_URL || ''
  let secret = env.DOBIUS_PULSE_WEBHOOK_SECRET || ''
  const file = path.join(home, '.dobius', 'pulse-webhook.env')
  if ((!url || !secret) && existsSync(file)) {
    try {
      const text = readFileSync(file, 'utf8')
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) {continue}
        const eq = trimmed.indexOf('=')
        if (eq < 0) {continue}
        const key = trimmed.slice(0, eq).trim()
        const value = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '')
        if (key === 'DOBIUS_PULSE_WEBHOOK_URL' && !url) {url = value}
        if (key === 'DOBIUS_PULSE_WEBHOOK_SECRET' && !secret) {secret = value}
      }
    } catch {
      // Fail open.
    }
  }
  return { url: url.trim(), secret: secret.trim() }
}

export async function sendErrorWebhooks({ projectsRoot, errors, config, fetchImpl = fetch }) {
  if (!config?.url) {
    return { sent: [], skipped: 'not-configured' }
  }
  const sentPath = path.join(projectsRoot, '_ops', 'live', 'errors', 'webhook-sent.json')
  const sent = new Set(readJson(sentPath, []))
  const delivered = []
  for (const error of errors) {
    if (error.auto_recovered) {continue}
    if (sent.has(error.fingerprint)) {continue}
    const body = {
      id: error.id,
      detected_at: error.detected_at,
      project: error.project,
      service: error.service,
      severity: error.severity,
      high_risk: error.high_risk,
      summary: error.summary,
      details: error.details,
      log_path: error.log_path,
      error_file: error.error_file,
      auto_recovered: error.auto_recovered,
      strike_hint: error.strike_hint
    }
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 3000)
      const response = await fetchImpl(config.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(config.secret ? { authorization: `Bearer ${  config.secret}` } : {})
        },
        body: JSON.stringify(body),
        signal: controller.signal
      })
      clearTimeout(timer)
      if (response && response.ok) {
        sent.add(error.fingerprint)
        delivered.push(error.id)
      }
    } catch {
      // Fail open: webhook problems never fail the pulse write.
    }
  }
  writeAtomic(sentPath, [...sent])
  return { sent: delivered, skipped: null }
}

export function probeDaemonStatus({ runner = runQuick } = {}) {
  try {
    const output = runner('/usr/local/bin/dobius', ['status', '--json'], 2500)
    const payload = JSON.parse(output)
    const runtime = payload?.result?.runtime
    const reachable = runtime?.reachable !== false && runtime?.state === 'ready'
    return {
      unreachable: !reachable,
      detail: reachable ? '' : `runtime state ${  runtime?.state ?? 'unknown'  }, reachable=${  String(runtime?.reachable)}`,
      auto_recovered: false
    }
  } catch (error) {
    return {
      unreachable: true,
      detail: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300),
      auto_recovered: false
    }
  }
}
