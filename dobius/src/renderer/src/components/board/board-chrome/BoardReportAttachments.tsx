import React, { useRef } from 'react'
import { Camera, ImagePlus, X } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import { VERTEX_TASK_ATTACHMENTS_MAX } from '../../../../../shared/vertex-task-types'
import { MAX_MB, SMALL_BUTTON_CLASS, type PendingImage } from './board-report-dialog-model'

type BoardReportAttachmentsProps = {
  images: PendingImage[]
  imageError: string | null
  disabled: boolean
  capturing: boolean
  onRemove: (key: string) => void
  onFiles: (files: File[]) => void
  onCaptureWindow: () => void
}

/** The screenshots block of the report dialog: thumbnails, add, capture. */
export function BoardReportAttachments({
  images,
  imageError,
  disabled,
  capturing,
  onRemove,
  onFiles,
  onCaptureWindow
}: BoardReportAttachmentsProps): React.JSX.Element {
  const fileInputRef = useRef<HTMLInputElement>(null)
  return (
    <div
      role="group"
      aria-label={translate('board.report.attachmentsLabel', 'Screenshots (optional)')}
      className="flex flex-col gap-2 text-xs font-medium text-[var(--board-text)]"
    >
      <span>{translate('board.report.attachmentsLabel', 'Screenshots (optional)')}</span>
      {images.length ? (
        <ul className="grid grid-cols-4 gap-2">
          {images.map((image) => (
            <li key={image.key} className="relative">
              <img
                src={`data:${image.mime};base64,${image.dataBase64}`}
                alt={image.name}
                title={image.name}
                className="aspect-video w-full rounded-[8px] border border-[var(--board-panel-border)] object-cover object-top"
              />
              <button
                type="button"
                aria-label={translate('board.report.removeImage', 'Remove {{name}}', {
                  name: image.name
                })}
                onClick={() => onRemove(image.key)}
                className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full border border-[var(--board-panel-border)] bg-[var(--board-panel)] text-[var(--board-text-muted)] hover:text-[var(--board-text)]"
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={SMALL_BUTTON_CLASS}
          disabled={disabled}
          onClick={() => fileInputRef.current?.click()}
        >
          <ImagePlus className="size-3.5" />
          {translate('board.report.addImage', 'Add image…')}
        </button>
        <button
          type="button"
          className={SMALL_BUTTON_CLASS}
          disabled={disabled}
          onClick={onCaptureWindow}
        >
          <Camera className="size-3.5" />
          {capturing
            ? translate('board.report.capturing', 'Capturing…')
            : translate('board.report.captureWindow', 'Capture app window')}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          className="hidden"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? [])
            event.target.value = ''
            onFiles(files)
          }}
        />
      </div>
      <p className="text-[11px] font-normal text-[var(--board-text-muted)]">
        {translate(
          'board.report.attachHint',
          'Paste, drop or add up to {{max}} images. PNG, JPG, WebP or GIF, {{mb}} MB each.',
          { max: VERTEX_TASK_ATTACHMENTS_MAX, mb: MAX_MB }
        )}
      </p>
      {imageError ? (
        <p role="alert" className="text-[11px] font-normal text-[var(--board-danger-text)]">
          {imageError}
        </p>
      ) : null}
    </div>
  )
}
