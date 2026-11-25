import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { LEAD_ID_PATTERN, MAX_WORKERS_PER_LEAD } from '../../shared/lead-caps'
import { isTuiAgent } from '../../shared/tui-agent-config'
import type { TuiAgent } from '../../shared/types'
import { DOBIUS_DIR_NAME } from './orchestrator-instructions'

export const LEAD_CONFIG_FILE_NAME = 'lead.json'
export const LEAD_PROFILE_PATTERN = LEAD_ID_PATTERN
export const LEAD_PROFILE_PREFIX = 'lead-'
export const DEFAULT_WORKER_AGENT: TuiAgent = 'codex'

/** Which CLI runs the lead itself. Hermes is the default; Claude Code needs no extra login. */
export type LeadAgent = 'hermes' | 'claude'
const LEAD_AGENTS: readonly LeadAgent[] = ['hermes', 'claude']
// Why so strict: the model goes into a shell command unquoted.
const LEAD_MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
// Why: it goes into the seed text and shell commands the lead runs, so no quotes or newlines.
const BOARD_WORKSPACE_PATTERN = /^[a-z]+:[A-Za-z0-9 ._/:-]{1,200}$/

export type LeadConfig = {
  profile: string
  projectId: string
  workerAgent: TuiAgent
  maxWorkers: number
  leadAgent: LeadAgent
  /** Claude Code only: `--model` for the lead (e.g. haiku). Absent = the CLI default. */
  leadModel?: string
  /**
   * Worktree selector of the workspace whose Board shows the lead and its workers
   * (e.g. `name:BUGS`). They still work in this repo. Absent = this worktree's Board.
   */
  boardWorkspace?: string
}

export function leadConfigPath(repoPath: string): string {
  return join(repoPath, DOBIUS_DIR_NAME, LEAD_CONFIG_FILE_NAME)
}

/** Lowercase, non [a-z0-9_-] runs become '-', trimmed; falls back to 'project'. */
export function slugifyProjectName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
  // Why: the profile is `lead-` + slug and the whole thing must fit the 64-char pattern.
  return (slug || 'project').slice(0, 64 - LEAD_PROFILE_PREFIX.length)
}

export function defaultLeadConfig(repoPath: string): LeadConfig {
  const slug = slugifyProjectName(basename(repoPath))
  return {
    profile: `${LEAD_PROFILE_PREFIX}${slug}`,
    projectId: slug,
    workerAgent: DEFAULT_WORKER_AGENT,
    maxWorkers: MAX_WORKERS_PER_LEAD,
    leadAgent: 'hermes'
  }
}

/** The project slug a profile was derived from; used for ~/.dobius/leads/<slug>. */
export function leadSlugFromProfile(profile: string): string {
  return profile.startsWith(LEAD_PROFILE_PREFIX)
    ? profile.slice(LEAD_PROFILE_PREFIX.length) || profile
    : profile
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function validateLeadConfig(value: unknown, filePath: string): LeadConfig {
  if (!isRecord(value)) {
    throw new Error(`${filePath}: expected a JSON object`)
  }
  const { profile, projectId, workerAgent, maxWorkers, leadAgent, leadModel, boardWorkspace } =
    value
  if (typeof profile !== 'string' || !LEAD_PROFILE_PATTERN.test(profile)) {
    throw new Error(`${filePath}: "profile" must match ${LEAD_PROFILE_PATTERN}`)
  }
  if (typeof projectId !== 'string' || !LEAD_PROFILE_PATTERN.test(projectId)) {
    throw new Error(`${filePath}: "projectId" must match ${LEAD_PROFILE_PATTERN}`)
  }
  if (!isTuiAgent(workerAgent)) {
    throw new Error(`${filePath}: "workerAgent" is not a known TUI agent`)
  }
  if (
    typeof maxWorkers !== 'number' ||
    !Number.isInteger(maxWorkers) ||
    maxWorkers < 1 ||
    maxWorkers > MAX_WORKERS_PER_LEAD
  ) {
    throw new Error(
      `${filePath}: "maxWorkers" must be an integer from 1 to ${MAX_WORKERS_PER_LEAD}`
    )
  }
  if (typeof leadAgent !== 'string' || !(LEAD_AGENTS as readonly string[]).includes(leadAgent)) {
    throw new Error(`${filePath}: "leadAgent" must be one of ${LEAD_AGENTS.join(', ')}`)
  }
  if (
    leadModel !== undefined &&
    (typeof leadModel !== 'string' || !LEAD_MODEL_PATTERN.test(leadModel))
  ) {
    throw new Error(`${filePath}: "leadModel" must match ${LEAD_MODEL_PATTERN}`)
  }
  if (
    boardWorkspace !== undefined &&
    (typeof boardWorkspace !== 'string' || !BOARD_WORKSPACE_PATTERN.test(boardWorkspace))
  ) {
    throw new Error(`${filePath}: "boardWorkspace" must be a worktree selector like name:BUGS`)
  }
  return {
    profile,
    projectId,
    workerAgent,
    maxWorkers,
    leadAgent: leadAgent as LeadAgent,
    ...(leadModel === undefined ? {} : { leadModel }),
    ...(boardWorkspace === undefined ? {} : { boardWorkspace })
  }
}

/** Reads <repo>/.dobius/lead.json; missing keys take the repo-derived defaults. */
export function readLeadConfig(repoPath: string): LeadConfig {
  const filePath = leadConfigPath(repoPath)
  const defaults = defaultLeadConfig(repoPath)
  if (!existsSync(filePath)) {
    return defaults
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'))
  } catch (error) {
    throw new Error(`${filePath}: invalid JSON (${(error as Error).message})`)
  }
  if (!isRecord(parsed)) {
    throw new Error(`${filePath}: expected a JSON object`)
  }
  return validateLeadConfig({ ...defaults, ...parsed }, filePath)
}

/** Returns true when the file was created; an existing file is never touched. */
export function writeLeadConfigIfMissing(repoPath: string, config: LeadConfig): boolean {
  const filePath = leadConfigPath(repoPath)
  if (existsSync(filePath)) {
    return false
  }
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, `${JSON.stringify(config, null, 2)}\n`, { flag: 'wx' })
  return true
}
