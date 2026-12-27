#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  admissionGate,
  detectSystemErrors,
  loadWebhookConfig,
  probeDaemonStatus,
  recordSystemErrors,
  sampleHardware,
  sendErrorWebhooks
} from './fleet-pulse-health.mjs'

const DEFAULT_PROJECTS_ROOT = '/Users/bayou/Projects (Code)'
const DEFAULT_DOBIUS_CLI = '/usr/local/bin/dobius'
const RECENT_OUTPUT_MS = 3 * 60 * 1000
const STALLED_AFTER_MS = 60 * 60 * 1000
const GH_TOTAL_BUDGET_MS = 5000
const SKIPPED_DIRECTORY_NAMES = new Set(['node_modules', '_archive', '.git'])

function parseOptions(argv) {
  const options = { projectsRoot: DEFAULT_PROJECTS_ROOT, out: null, includeOpenPrs: true }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--out' && argv[index + 1]) {
      options.out = path.resolve(argv[++index])
    } else if (arg === '--projects-root' && argv[index + 1]) {
      options.projectsRoot = path.resolve(argv[++index])
    } else if (arg === '--no-gh') {
      options.includeOpenPrs = false
    } else if (arg === '--help') {
      options.help = true
    } else {
      throw new Error(`Unknown or incomplete option: ${arg}`)
    }
  }
  return options
}

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: options.cwd,
    encoding: 'utf8',
    timeout: options.timeoutMs ?? 2000,
    maxBuffer: options.maxBuffer ?? 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: options.env
  })
}

function listProjectCandidates(projectsRoot) {
  if (!existsSync(projectsRoot)) {
    return []
  }
  const topLevel = readdirSync(projectsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !SKIPPED_DIRECTORY_NAMES.has(entry.name))
    .map((entry) => path.join(projectsRoot, entry.name))
  const candidates = [...topLevel]
  for (const projectPath of topLevel) {
    try {
      candidates.push(
        ...readdirSync(projectPath, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && !SKIPPED_DIRECTORY_NAMES.has(entry.name))
          .map((entry) => path.join(projectPath, entry.name))
      )
    } catch {
      // One unreadable project folder must not stop the fleet scan.
    }
  }
  return [...new Set(candidates)]
}

function readRepoSnapshot(candidatePath) {
  if (!existsSync(path.join(candidatePath, '.git'))) {
    return null
  }
  try {
    const output = run('git', ['-C', candidatePath, 'status', '--porcelain', '--branch'], {
      timeoutMs: 2500
    })
    const lines = output.split(/\r?\n/).filter(Boolean)
    const branchLine = lines.find((line) => line.startsWith('## ')) ?? ''
    const branch = branchLine.slice(3).split('...')[0].trim() || null
    const dirty = lines.some((line) => !line.startsWith('## '))
    let remotes = ''
    try {
      remotes = run('git', ['-C', candidatePath, 'remote', '-v'], { timeoutMs: 1000 })
    } catch {
      // Local-only repositories still participate in every non-PR aggregate.
    }
    return {
      name: path.basename(candidatePath),
      path: path.resolve(candidatePath),
      worktreePath: path.resolve(candidatePath),
      branch,
      dirty,
      remotes
    }
  } catch (error) {
    return {
      name: path.basename(candidatePath),
      path: path.resolve(candidatePath),
      worktreePath: path.resolve(candidatePath),
      branch: null,
      dirty: null,
      scanError: error instanceof Error ? error.message : String(error),
      remotes: ''
    }
  }
}

export function scanGitRepos(projectsRoot) {
  return listProjectCandidates(projectsRoot)
    .map(readRepoSnapshot)
    .filter((repo) => repo !== null)
}

function walkJsonFiles(directory, output = []) {
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    return output
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORY_NAMES.has(entry.name)) {
        walkJsonFiles(path.join(directory, entry.name), output)
      }
    } else if (entry.isFile() && entry.name.endsWith('.json')) {
      output.push(path.join(directory, entry.name))
    }
  }
  return output
}

function stringField(record, ...keys) {
  for (const key of keys) {
    if (typeof record?.[key] === 'string' && record[key].trim()) {
      return record[key].trim()
    }
  }
  return ''
}

function dateMillis(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1e12 ? value * 1000 : value
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function parseStatusFile(filePath) {
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8'))
    const records = Array.isArray(raw) ? raw : [raw]
    return records
      .filter((record) => record && typeof record === 'object' && !Array.isArray(record))
      .map((record) => ({
        id: stringField(record, 'id') || path.basename(filePath, '.json'),
        project: stringField(record, 'project', 'projectName'),
        status: stringField(record, 'status').toLowerCase(),
        currentTask: stringField(record, 'current_task', 'currentTask'),
        worktreePath: stringField(record, 'worktreePath', 'worktree_path', 'cwd', 'path'),
        updatedAt: dateMillis(record.updated_at ?? record.updatedAt ?? record.timestamp),
        needsCarson: record.needs_carson === true,
        carsonAsk: typeof record.carson_ask === 'string' ? record.carson_ask : null,
        carsonUrgency: typeof record.carson_urgency === 'string' ? record.carson_urgency : null
      }))
  } catch {
    return []
  }
}

export function readStatusFiles(projectsRoot) {
  const statusRoot = path.join(projectsRoot, '_ops', 'live', 'status')
  return walkJsonFiles(statusRoot).flatMap(parseStatusFile)
}

export function parseTerminalList(value) {
  if (Array.isArray(value)) {
    return value.filter((item) => item && typeof item === 'object')
  }
  if (!value || typeof value !== 'object') {
    return []
  }
  const record = value
  if (record.ok === false) {
    return []
  }
  for (const key of ['terminals', 'items', 'sessions', 'data', 'result']) {
    if (Array.isArray(record[key])) {
      return record[key].filter((item) => item && typeof item === 'object')
    }
    if (record[key] && typeof record[key] === 'object') {
      const nested = parseTerminalList(record[key])
      if (nested.length) {
        return nested
      }
    }
  }
  return []
}

function connectedTerminal(record) {
  if (typeof record.connected === 'boolean') {
    return record.connected
  }
  if (typeof record.isConnected === 'boolean') {
    return record.isConnected
  }
  if (typeof record.connected === 'string') {
    return ['connected', 'running', 'active'].includes(record.connected.toLowerCase())
  }
  const state = stringField(record, 'connectionState', 'connection_status', 'status').toLowerCase()
  return ['connected', 'running', 'active'].includes(state)
}

function bareShellPrompt(preview) {
  const value = preview.trim()
  if (!value) {
    return true
  }
  return /^(?:\$|%|#|>|❯|➜|λ)(?:\s*)$/.test(value) || /^(?:\w+@[^\s:]+)(?::[^$#]*)?[$#]\s*$/.test(value)
}

function indicatesAgent(title, preview, record) {
  const text = `${title} ${preview} ${stringField(record, 'agent', 'agentName', 'agentType')}`
  return /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏◐◓◑◒⏳⌛]|\b(?:working|codex|claude|hermes|grok|friday|adam|swarm|vega|janus|agent)\b/i.test(text)
}

function normalizeTerminal(record) {
  const title = stringField(record, 'title', 'name', 'label')
  const preview = stringField(record, 'preview', 'outputPreview', 'lastOutputPreview', 'lastOutput', 'recentOutput')
  const worktreePath = stringField(record, 'worktreePath', 'worktree_path', 'cwd', 'workingDirectory', 'path')
  const lastOutputAt = dateMillis(record.lastOutputAt ?? record.last_output_at ?? record.lastOutputTimestamp)
  const connected = connectedTerminal(record)
  // Active means connected plus agent evidence, or fresh non-prompt output from the last 3 minutes.
  const active = connected && (indicatesAgent(title, preview, record) ||
    (lastOutputAt !== null && Date.now() - lastOutputAt <= RECENT_OUTPUT_MS && !bareShellPrompt(preview)))
  return {
    handle: stringField(record, 'handle', 'terminalHandle', 'id', 'ptyId') || title || 'terminal',
    title,
    worktreePath,
    branch: stringField(record, 'branch', 'branchName'),
    connected,
    lastOutputAt,
    preview,
    active,
    agentText: `${title} ${preview} ${stringField(record, 'agent', 'agentName', 'agentType')}`
  }
}

function pathMatches(candidate, root) {
  if (!candidate || !root) {
    return false
  }
  const resolvedCandidate = path.resolve(candidate)
  const resolvedRoot = path.resolve(root)
  return resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(`${resolvedRoot}${path.sep}`)
}

function matchingRepoForTerminal(terminal, repos) {
  return repos
    .filter((repo) => pathMatches(terminal.worktreePath, repo.worktreePath))
    .sort((a, b) => b.worktreePath.length - a.worktreePath.length)[0] ?? null
}

function statusMatchesRepo(status, repo) {
  return (status.worktreePath && pathMatches(status.worktreePath, repo.worktreePath)) ||
    (status.project && status.project.toLowerCase() === repo.name.toLowerCase())
}

function activeWorkerRecord(terminal, repo) {
  return {
    handle: terminal.handle,
    title: terminal.title,
    worktreePath: terminal.worktreePath || repo?.worktreePath || null,
    branch: terminal.branch || repo?.branch || null,
    connected: terminal.connected,
    lastOutputAt: terminal.lastOutputAt === null ? null : new Date(terminal.lastOutputAt).toISOString(),
    preview: terminal.preview.slice(0, 240)
  }
}

export function buildFleetPulse({ terminals = [], repos = [], statuses = [], now = Date.now(), errors = [] }) {
  const normalizedTerminals = terminals.map(normalizeTerminal)
  const activeWorkers = normalizedTerminals
    .filter((terminal) => terminal.active)
    .map((terminal) => activeWorkerRecord(terminal, matchingRepoForTerminal(terminal, repos)))
  const awaitingCommit = repos
    .filter((repo) => repo.dirty === true)
    .filter((repo) => {
      const repoTerminals = normalizedTerminals.filter((terminal) =>
        pathMatches(terminal.worktreePath, repo.worktreePath)
      )
      const repoStatuses = statuses.filter((status) => statusMatchesRepo(status, repo))
      const terminalLooksIdle = repoTerminals.length > 0 && repoTerminals.every((terminal) => !terminal.active)
      const statusLooksIdle = repoStatuses.some((status) => ['idle', 'done', 'completed'].includes(status.status))
      return terminalLooksIdle || statusLooksIdle
    })
    .map((repo) => ({
      id: `${repo.name}:${repo.branch ?? 'detached'}`,
      project: repo.name,
      worktreePath: repo.worktreePath,
      branch: repo.branch,
      dirty: true
    }))
  const stalledOrBlocked = statuses
    .filter((status) => status.status === 'blocked' || status.status === 'stalled' ||
      (status.status === 'working' && status.updatedAt !== null && now - status.updatedAt > STALLED_AFTER_MS))
    .map((status) => ({
      id: status.id,
      project: status.project,
      status: status.status,
      current_task: status.currentTask || null,
      updated_at: status.updatedAt === null ? null : new Date(status.updatedAt).toISOString()
    }))
  const needsCarson = statuses
    .filter((status) => status.needsCarson)
    .map((status) => ({
      id: status.id,
      project: status.project,
      status: status.status,
      carson_ask: status.carsonAsk,
      carson_urgency: status.carsonUrgency
    }))
  const activeCodexWorkers = normalizedTerminals.filter((terminal) =>
    terminal.active && /\bcodex\b/i.test(terminal.agentText)
  ).length
  return {
    generated_at: new Date(now).toISOString(),
    summary: {
      live_count: activeWorkers.length,
      active_codex_workers: activeCodexWorkers,
      awaiting_commit_count: awaitingCommit.length,
      open_pr_count: 0,
      stalled_or_blocked_count: stalledOrBlocked.length,
      needs_carson_count: needsCarson.length
    },
    active_workers: activeWorkers,
    awaiting_commit: awaitingCommit,
    open_prs: [],
    stalled_or_blocked: stalledOrBlocked,
    needs_carson: needsCarson,
    errors: [...errors]
  }
}

function readTerminalOutputOnce(projectsRoot) {
  try {
    const output = run(DEFAULT_DOBIUS_CLI, ['terminal', 'list', '--json'], {
      cwd: projectsRoot,
      timeoutMs: 10000,
      maxBuffer: 8 * 1024 * 1024
    })
    const payload = JSON.parse(output)
    if (payload?.ok === false) {
      return { terminals: [], error: payload.error?.message ?? 'Dobius terminal list returned ok=false' }
    }
    return { terminals: parseTerminalList(payload), error: null }
  } catch (error) {
    return { terminals: [], error: error instanceof Error ? error.message : String(error) }
  }
}


function cwdForPid(pid) {
  try {
    const output = run('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { timeoutMs: 1500 })
    const line = output.split(/\r?\n/).find((item) => item.startsWith('n'))
    return line ? line.slice(1) : ''
  } catch {
    return ''
  }
}

// Fallback when the Dobius runtime cannot answer terminal list.
// Counts live Codex/Claude CLI workers from the process table. Never restarts the app.
function readProcessWorkers() {
  try {
    const output = run('ps', ['-ax', '-o', 'pid=,command='], { timeoutMs: 3000, maxBuffer: 4 * 1024 * 1024 })
    const workers = []
    for (const line of output.split(/\r?\n/)) {
      const match = line.trim().match(/^(\d+)\s+(.*)$/)
      if (!match) {
        continue
      }
      const pid = match[1]
      const command = match[2]
      const isCodex = /\/bin\/codex(?:\s|$)/.test(command) && !/app-server|codex-code-mode-host/.test(command)
      const isClaude = /\/claude(?:\s|$)/.test(command) && !/Claude\.app/.test(command)
      if (!isCodex && !isClaude) {
        continue
      }
      const cwd = cwdForPid(pid)
      workers.push({
        handle: 'pid:' + pid,
        title: isCodex ? 'Codex' : 'Claude',
        name: isCodex ? 'Codex' : 'Claude',
        worktreePath: cwd,
        branch: '',
        connected: true,
        lastOutputAt: Date.now(),
        preview: command.slice(0, 180)
      })
    }
    return workers
  } catch {
    return []
  }
}

function readTerminalOutput(projectsRoot) {
  const first = readTerminalOutputOnce(projectsRoot)
  if (!first.error) {
    return { ...first, recovered: false }
  }
  // Safe self-heal: retry the read once. Never restart Dobius+.app or the daemon.
  const second = readTerminalOutputOnce(projectsRoot)
  if (!second.error) {
    return { ...second, recovered: true, firstError: first.error }
  }
  return { ...second, recovered: false }
}

function githubRemote(repo) {
  return /github\.com[:/]/i.test(repo.remotes ?? '')
}

function collectOpenPrs(repos, { enabled = true, now = Date.now() } = {}) {
  if (!enabled) {
    return { openPrs: [], error: null }
  }
  const githubRepos = repos.filter(githubRemote)
  if (githubRepos.length === 0) {
    return { openPrs: [], error: null }
  }
  const deadline = now + GH_TOTAL_BUDGET_MS
  const openPrs = []
  for (const repo of githubRepos) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      return { openPrs: [], error: `gh query budget exceeded after ${GH_TOTAL_BUDGET_MS}ms` }
    }
    try {
      const output = run('gh', [
        'pr', 'list', '--state', 'open', '--limit', '100',
        '--json', 'number,title,url,headRefName,baseRefName,author'
      ], {
        cwd: repo.worktreePath,
        timeoutMs: Math.min(1200, remaining),
        env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' }
      })
      const prs = JSON.parse(output)
      if (!Array.isArray(prs)) {
        throw new Error('gh returned a non-array PR payload')
      }
      openPrs.push(...prs.map((pr) => ({ ...pr, project: repo.name })))
    } catch (error) {
      const detail = error instanceof Error ? (error.code || error.message) : String(error)
      return { openPrs: [], error: `gh query failed for ${repo.name}: ${String(detail).slice(0, 220)}` }
    }
  }
  return { openPrs, error: null }
}

function writeAtomic(filePath, value) {
  mkdirSync(path.dirname(filePath), { recursive: true })
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  renameSync(temporaryPath, filePath)
}

export async function generateFleetPulse({ projectsRoot = DEFAULT_PROJECTS_ROOT, out = null, includeOpenPrs = true, probeDaemon = true, webhook = true } = {}) {
  const repos = scanGitRepos(projectsRoot)
  const statuses = readStatusFiles(projectsRoot)
  const terminalResult = readTerminalOutput(projectsRoot)
  const errors = []
  if (terminalResult.error) {
    const fallback = readProcessWorkers()
    if (fallback.length > 0) {
      terminalResult.terminals = fallback
      terminalResult.fallback = 'process-table'
      errors.push(`terminal list: ${terminalResult.error}; used process-table fallback (${fallback.length})`)
    } else {
      errors.push(`terminal list: ${terminalResult.error}`)
    }
  } else if (terminalResult.recovered) {
    errors.push(`terminal list: recovered after ${terminalResult.firstError}`)
  }
  const ghResult = collectOpenPrs(repos, { enabled: includeOpenPrs })
  if (ghResult.error) {
    errors.push(ghResult.error)
  }
  const pulse = buildFleetPulse({ terminals: terminalResult.terminals, repos, statuses, errors })
  pulse.open_prs = ghResult.openPrs
  pulse.summary.open_pr_count = ghResult.openPrs.length

  const daemon = probeDaemon ? probeDaemonStatus() : null
  const detected = detectSystemErrors({
    terminals: terminalResult.terminals,
    statuses,
    scanErrors: errors,
    daemon,
    now: Date.now()
  })
  const recorded = recordSystemErrors({ projectsRoot, errors: detected })
  pulse.system_errors = recorded.map((event) => ({
    id: event.id,
    detected_at: event.detected_at,
    project: event.project,
    service: event.service,
    severity: event.severity,
    high_risk: event.high_risk,
    summary: event.summary,
    details: event.details,
    log_path: event.log_path,
    error_file: event.error_file,
    auto_recovered: event.auto_recovered,
    strike_hint: event.strike_hint,
    needs_carson: event.needs_carson,
    carson_urgency: event.carson_urgency
  }))
  pulse.summary.system_error_count = pulse.system_errors.filter((event) => !event.auto_recovered).length
  const escalated = recorded.filter((event) => event.needs_carson).length
  if (escalated > 0) {
    pulse.summary.needs_carson_count += escalated
  }

  pulse.hardware = sampleHardware()
  pulse.admission = admissionGate(pulse.hardware)

  if (webhook) {
    try {
      await sendErrorWebhooks({
        projectsRoot,
        errors: recorded,
        config: loadWebhookConfig()
      })
    } catch {
      // Fail open.
    }
  }

  const outputPath = out ?? path.join(projectsRoot, '_ops', 'live', 'PULSE.json')
  writeAtomic(outputPath, pulse)
  return pulse
}

function printHelp() {
  process.stdout.write('Usage: node fleet-pulse.mjs [--projects-root PATH] [--out PATH] [--no-gh]\n')
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : ''
if (import.meta.url === invokedPath) {
  try {
    const options = parseOptions(process.argv.slice(2))
    if (options.help) {
      printHelp()
    } else {
      generateFleetPulse(options).then((pulse) => {
        process.stdout.write(`${JSON.stringify(pulse.summary, null, 2)}\n`)
        for (const error of pulse.errors) {
          process.stderr.write(`fleet-pulse: ${error}\n`)
        }
      }).catch((error) => {
        process.stderr.write(`fleet-pulse: ${error instanceof Error ? error.message : String(error)}\n`)
        process.exitCode = 1
      })
    }
  } catch (error) {
    process.stderr.write(`fleet-pulse: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  }
}
