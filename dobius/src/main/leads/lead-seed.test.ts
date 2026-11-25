import { describe, expect, it } from 'vitest'
import { defaultLeadConfig, validateLeadConfig, type LeadConfig } from './lead-config'
import { buildLeadLaunchCommand, buildLeadSeedText } from './lead-seed'

const base: LeadConfig = {
  profile: 'lead-dobius-plus',
  projectId: 'dobius-plus',
  workerAgent: 'codex',
  maxWorkers: 1,
  leadAgent: 'hermes'
}
const seed = "/Users/me/it's/SEED.md"

describe('lead launch command', () => {
  it('keeps Hermes as the default lead', () => {
    expect(defaultLeadConfig('/x/dobius-plus').leadAgent).toBe('hermes')
    expect(buildLeadLaunchCommand(base, seed)).toBe(
      `hermes -p lead-dobius-plus chat --tui --query-file '/Users/me/it'\\''s/SEED.md'`
    )
  })

  it('starts Claude Code with the model and the seed as its first prompt', () => {
    const config = { ...base, leadAgent: 'claude' as const, leadModel: 'haiku' }
    expect(buildLeadLaunchCommand(config, seed)).toBe(
      `claude --model haiku "$(cat '/Users/me/it'\\''s/SEED.md')"`
    )
    expect(buildLeadLaunchCommand({ ...config, leadModel: undefined }, seed)).toBe(
      `claude "$(cat '/Users/me/it'\\''s/SEED.md')"`
    )
  })

  it('tells a Claude lead it is not a Hermes profile', () => {
    const text = buildLeadSeedText({
      repoPath: '/r',
      config: { ...base, leadAgent: 'claude' },
      instructions: 'You are Hermes profile `lead-dobius-plus`, lead for /r.'
    })
    expect(text).toContain('You are the Claude Code lead `lead-dobius-plus`')
    expect(text).toContain('- Your lead id: lead-dobius-plus')
    expect(text).not.toContain('Hermes')
  })
})

describe('validateLeadConfig', () => {
  it('rejects an unknown lead agent and an unsafe model', () => {
    expect(() => validateLeadConfig({ ...base, leadAgent: 'bash' }, 'lead.json')).toThrow(
      /leadAgent/
    )
    expect(() =>
      validateLeadConfig(
        { ...base, leadAgent: 'claude', leadModel: 'haiku; rm -rf ~' },
        'lead.json'
      )
    ).toThrow(/leadModel/)
    expect(validateLeadConfig({ ...base, leadAgent: 'claude', leadModel: 'haiku' }, 'f')).toEqual({
      ...base,
      leadAgent: 'claude',
      leadModel: 'haiku'
    })
  })
})

describe('boardWorkspace', () => {
  it('accepts a selector and tells the lead where its consoles go', () => {
    expect(validateLeadConfig({ ...base, boardWorkspace: 'name:BUGS' }, 'f').boardWorkspace).toBe(
      'name:BUGS'
    )
    expect(() => validateLeadConfig({ ...base, boardWorkspace: 'BUGS"; rm' }, 'f')).toThrow(
      /boardWorkspace/
    )
    const text = buildLeadSeedText({
      repoPath: '/r/LEAD',
      config: base,
      instructions: 'x',
      board: { id: 'repo::/r/$(x) BUGS', name: 'BUGS' }
    })
    expect(text).toContain('Board workspace: BUGS')
    expect(text).toContain("--worktree 'id:repo::/r/$(x) BUGS' --workdir active")
    expect(buildLeadSeedText({ repoPath: '/r', config: base, instructions: 'x' })).not.toContain(
      'Board workspace'
    )
  })
})
