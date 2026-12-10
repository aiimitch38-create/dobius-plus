import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** Packaged build provenance, never a guessed current branch or working directory. */
export function readBuildSourceIdentity(resourcesPath: string): Record<string, string | number> {
  try {
    const file = join(resourcesPath, 'BUILD-PROVENANCE.json')
    if (statSync(file).size > 16 * 1024) {
      return {}
    }
    const value = JSON.parse(readFileSync(file, 'utf8'))
    if (
      typeof value.commit !== 'string' ||
      !/^[a-f0-9]{7,40}$/.test(value.commit) ||
      value.dirty !== false
    ) {
      return {}
    }
    return {
      buildSourceRevision: value.commit,
      ...(Number.isSafeInteger(value.buildNumber) && value.buildNumber > 0
        ? { buildNumber: value.buildNumber }
        : {})
    }
  } catch {
    return {}
  }
}
