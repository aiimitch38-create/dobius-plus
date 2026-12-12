import type { AutomationLoopScope } from '../../../../../shared/automation-loop-types'
import type { LoopWorkspace } from '../../../../../shared/automation-loop-scope'
import { loopScopeWorkspaceIds } from '../../../../../shared/automation-loop-scope'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Hint, SectionLabel, type SetField } from './loop-form-ui'
import type { LoopFormValues } from './loop-form'
import { projectScopeKey } from './loop-scope-catalog'

export function LoopScopeChoice({
  value,
  onChange,
  workspaces,
  label,
  includeBoard = false
}: {
  value?: AutomationLoopScope
  onChange: (scope: AutomationLoopScope | undefined) => void
  workspaces: readonly LoopWorkspace[]
  label: string
  includeBoard?: boolean
}): React.JSX.Element {
  const projects = [
    ...new Map(
      workspaces
        .filter((w) => w.projectId && !w.hostId.startsWith('runtime:'))
        .map((w) => [projectScopeKey(w.projectId!, w.hostId), w])
    ).entries()
  ]
  const key =
    value?.type === 'all-consoles'
      ? 'all'
      : value?.type === 'project'
        ? projectScopeKey(value.projectId, value.hostId)
        : 'board'
  return (
    <div className="flex flex-col gap-2">
      <SectionLabel>{label}</SectionLabel>
      <Select
        value={key}
        onValueChange={(next) => {
          if (next === 'all') {
            onChange({ type: 'all-consoles' })
            return
          }
          if (next === 'board') {
            onChange(undefined)
            return
          }
          const workspace = projects.find(([id]) => id === next)?.[1]
          if (workspace?.projectId) {
            onChange({ type: 'project', projectId: workspace.projectId, hostId: workspace.hostId })
          }
        }}
      >
        <SelectTrigger aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {includeBoard && <SelectItem value="board">This board (default)</SelectItem>}
          <SelectItem value="all">All Dobius consoles</SelectItem>
          {value?.type === 'project' && !projects.some(([id]) => id === key) && (
            <SelectItem value={key} disabled>
              Selected project unavailable
            </SelectItem>
          )}
          {projects.map(([id, workspace]) => (
            <SelectItem key={id} value={id}>
              Selected project: {workspace.label ?? workspace.projectId} · {workspace.hostId}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function BoardLoopScope({
  form,
  set,
  workspaces
}: {
  form: LoopFormValues
  set: SetField
  workspaces: readonly LoopWorkspace[]
}): React.JSX.Element {
  const ids = loopScopeWorkspaceIds({ scope: form.scope, worktreeId: '' }, workspaces)
  return (
    <section className="flex flex-col gap-3">
      <LoopScopeChoice
        label="Execution scope"
        value={form.scope}
        workspaces={workspaces}
        includeBoard
        onChange={(scope) => {
          set('scope', scope)
          set('contextWorktreeId', undefined)
        }}
      />
      <Hint>
        The saved scope controls recipients. Changing the list filter does not change any loop.
      </Hint>
      {form.scope && (
        <>
          <Hint>
            All consoles includes boards on this runtime and its SSH hosts. Other Dobius runtimes
            are excluded. Selected projects stay on the displayed host.
          </Hint>
          <Select
            value={form.contextWorktreeId || 'none'}
            onValueChange={(id) => set('contextWorktreeId', id === 'none' ? undefined : id)}
          >
            <SelectTrigger aria-label="Command or goal-card workspace">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No command or goal-card workspace</SelectItem>
              {workspaces
                .filter((w) => ids.includes(w.worktreeId))
                .map((w) => (
                  <SelectItem key={w.worktreeId} value={w.worktreeId}>
                    {w.label ?? w.worktreeId} · {w.worktreeId}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <Hint>Choose a workspace explicitly if the loop uses a command or goal-card stop.</Hint>
        </>
      )}
    </section>
  )
}
