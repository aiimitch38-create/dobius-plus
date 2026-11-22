import React, { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useMountedRef } from '@/hooks/useMountedRef'
import { translate } from '@/i18n/i18n'
import { describeAppView } from '@/lib/bug-report-element-context'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store'
import { useActiveWorktree } from '@/store/selectors'
import {
  APP_FEEDBACK_DETAILS_MAX,
  APP_FEEDBACK_TITLE_MAX,
  buildAppFeedbackTaskInput,
  type AppFeedbackKind
} from '../../../../../shared/app-feedback'
import {
  isVertexTaskAttachmentMime,
  VERTEX_TASK_ATTACHMENT_MAX_BYTES,
  VERTEX_TASK_ATTACHMENTS_MAX
} from '../../../../../shared/vertex-task-types'
import { BOARD_FLOATING_PANEL_CLASS } from './board-surface-classes'
import { BoardReportAttachments } from './BoardReportAttachments'
import {
  attachCountError,
  attachSizeError,
  base64ByteLength,
  CAPTURE_HIDE_MS,
  FIELD_CLASS,
  nextPendingImageKey,
  pendingPng,
  readAppVersion,
  readFileAsBase64,
  uploadImages,
  type PendingImage
} from './board-report-dialog-model'

/** What a picked element hands the dialog: a starting title, the captured
 *  evidence (already redacted) and its cropped screenshot. */
export type BoardReportPrefill = {
  title: string
  context: string
  images: PendingImage[]
}

export type BoardReportDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Hands off to the app-wide "Send Feedback" dialog (the Dobius team, not the Kanban). */
  onSendFeedbackInstead: () => void
  /** Read once on mount; the host remounts the dialog (key) for a new pick. */
  prefill?: BoardReportPrefill
}

export function BoardReportDialog({
  open,
  onOpenChange,
  onSendFeedbackInstead,
  prefill
}: BoardReportDialogProps): React.JSX.Element {
  const [kind, setKind] = useState<AppFeedbackKind>('bug')
  const [title, setTitle] = useState(prefill?.title ?? '')
  const [details, setDetails] = useState('')
  const [images, setImages] = useState<PendingImage[]>(prefill?.images ?? [])
  const [context, setContext] = useState(prefill?.context ?? '')
  const [imageError, setImageError] = useState<string | null>(null)
  const [capturing, setCapturing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const mountedRef = useMountedRef()
  const titleRef = useRef<HTMLInputElement>(null)
  const activeWorktree = useActiveWorktree()
  const studio = useAppStore((s) => s.boardStudio)
  // Why: the dialog also opens from the status bar and the pick hotkey.
  const activeView = useAppStore((s) => s.activeView)

  const canSubmit = title.trim().length > 0 && !isSubmitting && !capturing

  const addFiles = async (files: Iterable<File>): Promise<void> => {
    const next: PendingImage[] = []
    let message: string | null = null
    for (const file of files) {
      if (images.length + next.length >= VERTEX_TASK_ATTACHMENTS_MAX) {
        message = attachCountError(VERTEX_TASK_ATTACHMENTS_MAX)
        break
      }
      if (!isVertexTaskAttachmentMime(file.type)) {
        message = translate(
          'board.report.attachTypeError',
          'Only PNG, JPG, WebP or GIF images can be attached.'
        )
        continue
      }
      if (file.size > VERTEX_TASK_ATTACHMENT_MAX_BYTES) {
        message = attachSizeError(file.name)
        continue
      }
      try {
        next.push({
          key: nextPendingImageKey(),
          name: file.name || `image.${file.type.split('/')[1]}`,
          mime: file.type,
          bytes: file.size,
          dataBase64: await readFileAsBase64(file)
        })
      } catch (err) {
        console.error('Failed to read image:', err)
        message = translate(
          'board.report.attachTypeError',
          'Only PNG, JPG, WebP or GIF images can be attached.'
        )
      }
    }
    if (!mountedRef.current) {
      return
    }
    setImageError(message)
    if (next.length) {
      setImages((current) => [...current, ...next])
    }
  }

  const captureWindow = async (): Promise<void> => {
    if (images.length >= VERTEX_TASK_ATTACHMENTS_MAX) {
      setImageError(attachCountError(VERTEX_TASK_ATTACHMENTS_MAX))
      return
    }
    setCapturing(true)
    setImageError(null)
    try {
      await new Promise((resolve) => setTimeout(resolve, CAPTURE_HIDE_MS))
      const dataBase64 = await window.api.vertexTasks.captureWindow()
      if (!mountedRef.current) {
        return
      }
      if (!dataBase64) {
        setImageError(translate('board.report.captureFailed', 'Could not capture the app window.'))
        return
      }
      if (base64ByteLength(dataBase64) > VERTEX_TASK_ATTACHMENT_MAX_BYTES) {
        setImageError(attachSizeError('App window capture'))
        return
      }
      setImages((current) => [
        ...current,
        pendingPng(`app-window-${current.length + 1}.png`, dataBase64)
      ])
    } catch (err) {
      console.error('Failed to capture app window:', err)
      if (mountedRef.current) {
        setImageError(translate('board.report.captureFailed', 'Could not capture the app window.'))
      }
    } finally {
      if (mountedRef.current) {
        setCapturing(false)
      }
    }
  }

  const submit = async (): Promise<void> => {
    if (!canSubmit) {
      return
    }
    setIsSubmitting(true)
    setError(null)
    try {
      const appVersion = await readAppVersion()
      const input = buildAppFeedbackTaskInput({
        kind,
        title,
        // Why note first: the builder caps the body, so the operator's words
        // survive and the captured evidence is what gets cut.
        details: [details.trim(), context].filter(Boolean).join('\n\n'),
        context: {
          appVersion,
          view: describeAppView(activeView, studio),
          worktreeName: activeWorktree?.displayName ?? null
        }
      })
      const created = await window.api.vertexTasks.create(input)
      if (!created) {
        throw new Error('vertexTasks.create returned null')
      }
      const { attached, failed } = await uploadImages(created.id, images)
      if (attached.length) {
        // Why: agents read the card body, so each file's absolute path goes
        // there as plain text; the record on the task is for the UI.
        const lines = attached.map((path) => `Screenshot: ${path}`).join('\n')
        const updated = await window.api.vertexTasks.update(created.id, {
          description: `${created.description}\n\n${lines}`
        })
        if (!updated) {
          console.warn(
            'Report card created, but its screenshot paths could not be added to the description'
          )
        }
      }
      if (!mountedRef.current) {
        return
      }
      toast.success(translate('board.report.added', 'Added to Kanban'), {
        action: {
          label: translate('board.report.openKanban', 'Open Kanban'),
          onClick: () => useAppStore.getState().setBoardStudio('kanban')
        }
      })
      if (failed > 0) {
        toast.warning(
          translate(
            'board.report.attachFailed',
            '{{failed}} of {{total}} images could not be attached. The card was still created.',
            { failed, total: images.length }
          )
        )
      }
      setTitle('')
      setDetails('')
      setImages([])
      setContext('')
      setImageError(null)
      setKind('bug')
      onOpenChange(false)
    } catch (err) {
      console.error('Failed to add report to Kanban:', err)
      if (mountedRef.current) {
        setError(
          translate('board.report.failed', 'Could not add this to the Kanban. Your text is kept.')
        )
      }
    } finally {
      if (mountedRef.current) {
        setIsSubmitting(false)
      }
    }
  }

  const kindOptions: { value: AppFeedbackKind; label: string }[] = [
    { value: 'bug', label: translate('board.report.kindBug', 'Bug') },
    { value: 'change', label: translate('board.report.kindChange', 'Change request') }
  ]

  return (
    <Dialog open={open && !capturing} onOpenChange={onOpenChange}>
      <DialogContent
        data-surface="board"
        className={cn(
          BOARD_FLOATING_PANEL_CLASS,
          'gap-4 rounded-[var(--board-radius-panel)] p-5 backdrop-blur-none sm:max-w-md dark:border-[var(--board-panel-border)] dark:bg-[var(--board-panel)] dark:shadow-(--board-shadow)'
        )}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          titleRef.current?.focus()
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            void submit()
          }
        }}
        onPaste={(event) => {
          // Why: only the paste event's own payload is read; the system
          // clipboard is never polled.
          const files = Array.from(event.clipboardData?.files ?? []).filter((file) =>
            file.type.startsWith('image/')
          )
          if (files.length) {
            event.preventDefault()
            void addFiles(files)
          }
        }}
        onDragOver={(event) => {
          if (Array.from(event.dataTransfer?.types ?? []).includes('Files')) {
            event.preventDefault()
          }
        }}
        onDrop={(event) => {
          const files = Array.from(event.dataTransfer?.files ?? [])
          if (files.length) {
            event.preventDefault()
            void addFiles(files)
          }
        }}
      >
        <DialogHeader>
          <DialogTitle className="text-[15px] font-bold text-[var(--board-text)]">
            {translate('board.report.title', 'Report a bug or request a change')}
          </DialogTitle>
          <DialogDescription className="text-xs text-[var(--board-text-muted)]">
            {translate(
              'board.report.description',
              'This becomes a card on the Kanban for the Dobius lead to pick up.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div
          role="radiogroup"
          aria-label={translate('board.report.kindLabel', 'Type')}
          className="flex gap-1 rounded-[10px] bg-[var(--board-panel-2)] p-1"
        >
          {kindOptions.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={kind === option.value}
              onClick={() => setKind(option.value)}
              className={cn(
                'flex-1 rounded-[8px] px-3 py-1.5 text-[13px] font-medium text-[var(--board-text-muted)]',
                kind === option.value &&
                  'bg-[var(--board-panel)] text-[var(--board-text)] shadow-(--board-shadow)'
              )}
            >
              {option.label}
            </button>
          ))}
        </div>

        <label className="flex flex-col gap-1.5 text-xs font-medium text-[var(--board-text)]">
          {translate('board.report.titleLabel', 'Title')}
          <input
            ref={titleRef}
            type="text"
            value={title}
            maxLength={APP_FEEDBACK_TITLE_MAX}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={translate('board.report.titlePlaceholder', 'One line: what happened?')}
            className={cn(FIELD_CLASS, 'h-9')}
          />
        </label>

        <label className="flex flex-col gap-1.5 text-xs font-medium text-[var(--board-text)]">
          {translate('board.report.detailsLabel', 'Details (optional)')}
          <textarea
            value={details}
            maxLength={APP_FEEDBACK_DETAILS_MAX}
            onChange={(event) => setDetails(event.target.value)}
            rows={6}
            placeholder={translate(
              'board.report.detailsPlaceholder',
              'What were you doing, where in the app, and what did you expect instead?'
            )}
            className={cn(FIELD_CLASS, 'min-h-28 resize-y')}
          />
        </label>

        <BoardReportAttachments
          images={images}
          imageError={imageError}
          disabled={isSubmitting || capturing}
          capturing={capturing}
          onRemove={(key) => setImages((current) => current.filter((item) => item.key !== key))}
          onFiles={(files) => void addFiles(files)}
          onCaptureWindow={() => void captureWindow()}
        />

        {context ? (
          <details className="text-xs text-[var(--board-text-muted)]">
            <summary className="cursor-pointer font-medium text-[var(--board-text)]">
              {translate('board.report.contextSummary', 'Details captured from the app')}
            </summary>
            <pre className="mt-2 max-h-40 overflow-auto rounded-[8px] bg-[var(--board-panel-2)] p-2 text-[11px] whitespace-pre-wrap">
              {context}
            </pre>
          </details>
        ) : null}

        {error ? (
          <p role="alert" className="text-xs text-[var(--board-danger-text)]">
            {error}
          </p>
        ) : null}

        <DialogFooter className="items-center sm:justify-between">
          <button
            type="button"
            onClick={onSendFeedbackInstead}
            className="text-xs text-[var(--board-text-muted)] underline-offset-2 hover:underline"
          >
            {translate(
              'board.report.sendFeedbackInstead',
              'Send feedback to the Dobius team instead'
            )}
          </button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
              {translate('board.report.cancel', 'Cancel')}
            </Button>
            <Button onClick={() => void submit()} disabled={!canSubmit}>
              {isSubmitting
                ? translate('board.report.adding', 'Adding…')
                : translate('board.report.submit', 'Add to Kanban')}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
