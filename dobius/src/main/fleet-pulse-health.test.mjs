import { mkdtempSync, readFileSync, readdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  admissionGate,
  detectSystemErrors,
  loadWebhookConfig,
  parseDfK,
  parseGpuUtilization,
  parseMemoryPressure,
  recordSystemErrors,
  sendErrorWebhooks
} from '../../scripts/fleet-pulse-health.mjs'

describe('admission gate', () => {
  it('is green when disk, memory, and load have headroom', () => {
    const gate = admissionGate({
      disk: { free_gib: 40 },
      memory: { pressure: 'normal', free_pct: 55 },
      cpu: { load_1m: 2, cores: 8, load_per_core: 0.25 }
    })
    expect(gate).toMatchObject({ status: 'green', recommended_max_heavy_jobs: 3, queue_heavy_work: false })
  })

  it('is yellow when disk is under 10 GiB', () => {
    const gate = admissionGate({
      disk: { free_gib: 6 },
      memory: { pressure: 'normal', free_pct: 40 },
      cpu: { load_1m: 1, cores: 8, load_per_core: 0.1 }
    })
    expect(gate.status).toBe('yellow')
    expect(gate.queue_heavy_work).toBe(true)
    expect(gate.recommended_max_heavy_jobs).toBe(1)
  })

  it('is red when disk is under 3 GiB or load is extreme', () => {
    expect(admissionGate({
      disk: { free_gib: 1.2 },
      memory: { pressure: 'normal', free_pct: 40 },
      cpu: { load_1m: 1, cores: 8, load_per_core: 0.1 }
    }).status).toBe('red')
    expect(admissionGate({
      disk: { free_gib: 40 },
      memory: { pressure: 'normal', free_pct: 40 },
      cpu: { load_1m: 20, cores: 8, load_per_core: 2.5 }
    }).status).toBe('red')
  })
})

describe('hardware parsers', () => {
  it('parses df, memory pressure, and gpu utilization', () => {
    expect(parseDfK('Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/disk 1000 100 512 50% /')).toEqual({
      free_bytes: 512 * 1024,
      total_bytes: 1000 * 1024,
      free_gib: 0
    })
    expect(parseMemoryPressure('System-wide memory free percentage: 47%')).toEqual({ free_pct: 47, pressure: 'normal' })
    expect(parseGpuUtilization('"Device Utilization %"=26')).toEqual({ utilization_pct: 26, available: true })
    expect(parseGpuUtilization('no gpu')).toEqual({ utilization_pct: null, available: false })
  })
})

describe('system errors and strikes', () => {
  it('detects daemon, build, deploy, exit, and wedged workers', () => {
    const now = Date.parse('2026-12-26T18:00:00.000Z')
    const errors = detectSystemErrors({
      now,
      daemon: { unreachable: true, detail: 'runtime starting' },
      terminals: [
        { title: 'build failed', preview: 'exit code 1', worktreePath: '/tmp/Plutus', connected: true, lastOutputAt: now },
        { title: 'deploy failed', preview: 'deployment failed', worktreePath: '/tmp/Janus', connected: true, lastOutputAt: now },
        { title: '⠋ working', preview: 'still going', worktreePath: '/tmp/Verlo', connected: true, lastOutputAt: now - 20 * 60 * 1000 }
      ],
      statuses: [{ id: 'swarm', project: 'Swarm', status: 'error', currentTask: 'boom' }]
    })
    const services = errors.map((error) => error.service).sort()
    expect(services).toContain('daemon')
    expect(services).toContain('build')
    expect(services).toContain('deploy')
    expect(services).toContain('worker')
    expect(errors.every((error) => error.id && error.detected_at && typeof error.high_risk === 'boolean')).toBe(true)
  })

  it('writes error files, incident log, and escalates on strike 3', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'fleet-pulse-'))
    const error = detectSystemErrors({
      now: Date.parse('2026-12-26T18:00:00.000Z'),
      daemon: { unreachable: true, detail: 'down' }
    })[0]
    const first = recordSystemErrors({ projectsRoot: root, errors: [error], now: 1_000 })
    expect(first[0].strike_hint).toBe(1)
    const second = recordSystemErrors({ projectsRoot: root, errors: [error], now: 1_000 + 61_000 })
    expect(second[0].strike_hint).toBe(2)
    const third = recordSystemErrors({ projectsRoot: root, errors: [error], now: 1_000 + 122_000 })
    expect(third[0].strike_hint).toBe(3)
    expect(third[0].needs_carson).toBe(true)
    expect(third[0].carson_urgency).toBe('urgent')
    const files = readdirSync(path.join(root, '_ops', 'live', 'errors')).filter((name) => name.endsWith('.json') && name !== 'strikes.json')
    expect(files.length).toBeGreaterThanOrEqual(3)
    const log = readFileSync(path.join(root, '_ops', 'INCIDENT-LOG.md'), 'utf8')
    expect(log).toContain('strike 3/3')
    expect(log).toContain('escalate')
  })
})

describe('webhook sender', () => {
  it('fails open when not configured and dedupes newly detected errors', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'fleet-webhook-'))
    const none = await sendErrorWebhooks({ projectsRoot: root, errors: [], config: { url: '', secret: '' } })
    expect(none.skipped).toBe('not-configured')

    const calls = []
    const fetchImpl = async (url, init) => {
      calls.push({ url, auth: init.headers.authorization, body: JSON.parse(init.body) })
      return { ok: true }
    }
    const error = {
      fingerprint: 'daemon-unreachable',
      id: 'err-1',
      detected_at: '2026-12-26T18:00:00.000Z',
      project: 'Dobius',
      service: 'daemon',
      severity: 'high',
      high_risk: true,
      summary: 'down',
      details: '',
      log_path: null,
      error_file: null,
      auto_recovered: false,
      strike_hint: 1
    }
    const recovered = { ...error, fingerprint: 'recovered', id: 'err-2', auto_recovered: true }
    const config = { url: 'https://example.test/hook', secret: 'secret-value' }
    const first = await sendErrorWebhooks({ projectsRoot: root, errors: [error, recovered], config, fetchImpl })
    const second = await sendErrorWebhooks({ projectsRoot: root, errors: [error], config, fetchImpl })
    expect(first.sent).toEqual(['err-1'])
    expect(second.sent).toEqual([])
    expect(calls).toHaveLength(1)
    expect(calls[0].auth).toBe('Bearer secret-value')
    expect(calls[0].body.id).toBe('err-1')
    expect(existsSync(path.join(root, '_ops', 'live', 'errors', 'webhook-sent.json'))).toBe(true)
  })

  it('reads webhook config from env without requiring a file', () => {
    expect(loadWebhookConfig({ env: {}, home: '/tmp/does-not-exist-dobius' })).toEqual({ url: '', secret: '' })
    expect(loadWebhookConfig({
      env: { DOBIUS_PULSE_WEBHOOK_URL: 'https://example.test', DOBIUS_PULSE_WEBHOOK_SECRET: 'abc' },
      home: '/tmp/does-not-exist-dobius'
    })).toEqual({ url: 'https://example.test', secret: 'abc' })
  })
})
