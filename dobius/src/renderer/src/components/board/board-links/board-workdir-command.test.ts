import { describe, expect, it } from 'vitest'
import { workdirLaunchCommand } from './board-workdir-command'

describe('workdirLaunchCommand', () => {
  it('moves into the work folder, then runs the command it would have used', () => {
    expect(workdirLaunchCommand('claude', "/p/it's here", undefined, undefined, 'darwin')).toBe(
      `cd '/p/it'\\''s here' && claude`
    )
    expect(workdirLaunchCommand('claude', '/p/LEAD', undefined, 'claude --verbose', 'darwin')).toBe(
      `cd '/p/LEAD' && claude --verbose`
    )
    expect(
      workdirLaunchCommand(
        'claude',
        '/p/LEAD',
        'claude --model haiku',
        'claude --verbose',
        'darwin'
      )
    ).toBe(`cd '/p/LEAD' && claude --model haiku`)
  })
})
