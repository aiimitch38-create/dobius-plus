import { readFileSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { isBugFixWorktreePath } from '../../../../shared/bug-fix-agent-profile'
import type { DobiusRuntimeService } from '../../dobius-runtime'

export const MAX_BOARD_CONSOLE_PROMPT_BYTES = 64 * 1024

/**
 * `{ workdirPath }` for a console whose card sits on `boardWorktreeId`'s Board while
 * the agent works in the `workdir` worktree; `{}` when there is no separate folder.
 */
export async function consoleWorkdir(
  runtime: Pick<DobiusRuntimeService, 'showManagedWorktree'>,
  workdir: string | undefined,
  board: { id: string; repoId: string; path: string }
): Promise<{ workdirPath?: string }> {
  if (!workdir) {
    return {}
  }
  const target = await runtime.showManagedWorktree(workdir)
  // Why same repo: the terminal runs on the Board's host; another repo may be remote (SSH).
  if (target.repoId !== board.repoId) {
    throw new Error('workdir_refused: the workdir must be a worktree of the same repo as the Board')
  }
  if (isBugFixWorktreePath(target.path) || isBugFixWorktreePath(board.path)) {
    // Why: auto-fix's restricted Claude is keyed on the Board folder; elsewhere it runs unrestricted.
    throw new Error('workdir_refused: bug auto-fix worktrees cannot be a console workdir')
  }
  return target.id === board.id ? {} : { workdirPath: target.path }
}

export function readPromptFile(path: string): string {
  if (!isAbsolute(path)) {
    throw new Error('promptFile must be an absolute path')
  }
  let stat: ReturnType<typeof statSync>
  try {
    stat = statSync(path)
  } catch (error) {
    throw new Error(
      `promptFile is not readable: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  if (!stat.isFile()) {
    throw new Error('promptFile must be a regular file')
  }
  if (stat.size > MAX_BOARD_CONSOLE_PROMPT_BYTES) {
    throw new Error(`promptFile exceeds ${MAX_BOARD_CONSOLE_PROMPT_BYTES} bytes`)
  }
  return readFileSync(path, 'utf8')
}
