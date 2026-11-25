import React, { useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { translate } from '@/i18n/i18n'

type NewWorkspaceDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Resolves when the room exists; rejects with a user-facing message. */
  onCreate: (name: string, description: string) => Promise<void>
}

// Why (Carson, 2026-11-25): a workspace is a room (name + what it is for) on the project's
// own folder. Making one must never create a git branch or worktree.
export function NewWorkspaceDialog({
  open,
  onOpenChange,
  onCreate
}: NewWorkspaceDialogProps): React.JSX.Element {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reset = (): void => {
    setName('')
    setDescription('')
    setError(null)
    setBusy(false)
  }

  const submit = async (): Promise<void> => {
    const trimmed = name.trim()
    if (!trimmed || busy) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      await onCreate(trimmed, description.trim())
      reset()
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Why: closing mid-create would let a second submit race the first.
        if (busy) {
          return
        }
        if (!next) {
          reset()
        }
        onOpenChange(next)
      }}
    >
      <DialogContent className="max-w-sm sm:max-w-sm">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-sm">
              {translate('board.newWorkspace.title', 'New workspace')}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {translate(
                'board.newWorkspace.subtitle',
                'A room for one kind of work, on this project. No git branch or worktree is made.'
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new-workspace-name">
              {translate('board.newWorkspace.name', 'Name')}
            </Label>
            <Input
              id="new-workspace-name"
              autoFocus
              value={name}
              placeholder={translate('board.newWorkspace.namePlaceholder', 'e.g. BUGS')}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new-workspace-description">
              {translate('board.newWorkspace.description', 'What is this room for?')}
            </Label>
            <Input
              id="new-workspace-description"
              value={description}
              placeholder={translate(
                'board.newWorkspace.descriptionPlaceholder',
                'e.g. Every bug card gets worked on here'
              )}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => onOpenChange(false)}
            >
              {translate('board.newWorkspace.cancel', 'Cancel')}
            </Button>
            <Button type="submit" disabled={!name.trim() || busy}>
              {translate('board.newWorkspace.create', 'Create workspace')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
