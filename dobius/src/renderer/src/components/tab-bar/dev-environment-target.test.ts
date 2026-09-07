import { describe, expect, it } from 'vitest'
import type { WorkspacePort, WorkspacePortScanResult } from '../../../../shared/workspace-ports'
import { resolveDevEnvironmentTarget } from './dev-environment-target'

function workspacePort(
  port: number,
  worktreeId: string,
  overrides: Partial<Extract<WorkspacePort, { kind: 'workspace' }>> = {}
): WorkspacePort {
  return {
    kind: 'workspace',
    id: `port-${port}`,
    bindHost: '127.0.0.1',
    connectHost: '127.0.0.1',
    port,
    protocol: 'http',
    owner: {
      worktreeId,
      repoId: 'repo',
      displayName: 'repo',
      path: '/repo',
      confidence: 'cwd'
    },
    ...overrides
  }
}

function scan(ports: WorkspacePort[]): WorkspacePortScanResult {
  return { platform: 'darwin', scannedAt: 0, ports }
}

describe('resolveDevEnvironmentTarget', () => {
  it('returns null when nothing is listening for the worktree', () => {
    expect(resolveDevEnvironmentTarget(scan([]), 'wt')).toBeNull()
    expect(resolveDevEnvironmentTarget(scan([workspacePort(5173, 'other')]), 'wt')).toBeNull()
  })

  it('returns null without a scan or a worktree', () => {
    expect(resolveDevEnvironmentTarget(null, 'wt')).toBeNull()
    expect(resolveDevEnvironmentTarget(scan([workspacePort(5173, 'wt')]), null)).toBeNull()
  })

  it('builds a url from the owned port', () => {
    expect(resolveDevEnvironmentTarget(scan([workspacePort(5173, 'wt')]), 'wt')).toEqual({
      url: 'http://127.0.0.1:5173',
      port: 5173
    })
  })

  it('prefers a port that advertised its own url over a lower one', () => {
    const target = resolveDevEnvironmentTarget(
      scan([
        workspacePort(3000, 'wt'),
        workspacePort(5173, 'wt', { advertisedUrl: 'http://localhost:5173/' })
      ]),
      'wt'
    )
    expect(target).toEqual({ url: 'http://localhost:5173/', port: 5173 })
  })

  it('breaks ties on the lowest port so the choice is stable', () => {
    const target = resolveDevEnvironmentTarget(
      scan([workspacePort(8080, 'wt'), workspacePort(3000, 'wt')]),
      'wt'
    )
    expect(target?.port).toBe(3000)
  })

  it('ignores non-http listeners and ports owned by containers', () => {
    const containerPort: WorkspacePort = {
      kind: 'container',
      id: 'container-5173',
      bindHost: '127.0.0.1',
      connectHost: '127.0.0.1',
      port: 5173,
      protocol: 'http'
    }
    const target = resolveDevEnvironmentTarget(
      scan([containerPort, workspacePort(9000, 'wt', { protocol: 'unknown' })]),
      'wt'
    )
    expect(target).toBeNull()
  })
})
