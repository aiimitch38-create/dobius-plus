import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readBuildSourceIdentity } from './build-source-identity'

describe('crash build source identity', () => {
  it('records the packaged clean revision and refuses missing, dirty or malformed provenance', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dobius-provenance-test-'))
    try {
      expect(readBuildSourceIdentity(dir)).toEqual({})
      const file = join(dir, 'BUILD-PROVENANCE.json')
      writeFileSync(file, JSON.stringify({ commit: 'c798d5b6', dirty: false, buildNumber: 93 }))
      expect(readBuildSourceIdentity(dir)).toEqual({
        buildSourceRevision: 'c798d5b6',
        buildNumber: 93
      })
      for (const value of [
        { commit: 'c798d5b6', dirty: true },
        { commit: 'main', dirty: false },
        null
      ]) {
        writeFileSync(file, JSON.stringify(value))
        expect(readBuildSourceIdentity(dir)).toEqual({})
      }
      writeFileSync(file, 'x'.repeat(16385))
      expect(readBuildSourceIdentity(dir)).toEqual({})
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
