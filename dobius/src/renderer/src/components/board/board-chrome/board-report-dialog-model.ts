/* Non-visual pieces of the board report dialog: the pending-image shape,
 * file reading, and the upload loop. Split out so the dialog stays small. */
import { translate } from '@/i18n/i18n'
import {
  VERTEX_TASK_ATTACHMENT_MAX_BYTES,
  type VertexTaskAttachmentMime
} from '../../../../../shared/vertex-task-types'

/** An image waiting in the dialog; uploaded only after the card exists. */
export type PendingImage = {
  key: string
  name: string
  mime: VertexTaskAttachmentMime
  bytes: number
  dataBase64: string
}

export const FIELD_CLASS =
  'w-full rounded-[10px] border border-[var(--board-panel-border)] bg-[var(--board-panel-2)] px-3 py-2 text-[13px] text-[var(--board-text)] outline-none placeholder:text-[var(--board-text-muted)] focus-visible:border-[var(--board-accent)]'

export const SMALL_BUTTON_CLASS =
  'flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--board-panel-border)] bg-[var(--board-panel-2)] px-2.5 text-xs font-medium text-[var(--board-text)] hover:border-[var(--board-accent)] disabled:opacity-50'

export const MAX_MB = Math.round(VERTEX_TASK_ATTACHMENT_MAX_BYTES / (1024 * 1024))
// Why: Radix animates the close for 200ms; the shot must wait for the dialog
// and its overlay to be gone, not just unmounted in React.
export const CAPTURE_HIDE_MS = 250

let imageKeyCounter = 0

export function nextPendingImageKey(): string {
  imageKeyCounter += 1
  return `img-${imageKeyCounter}`
}

export function base64ByteLength(dataBase64: string): number {
  return Math.floor((dataBase64.length * 3) / 4)
}

/** A PNG captured by main (window or picked element) as a pending image. */
export function pendingPng(name: string, dataBase64: string): PendingImage {
  return {
    key: nextPendingImageKey(),
    name,
    mime: 'image/png',
    bytes: base64ByteLength(dataBase64),
    dataBase64
  }
}

export function attachCountError(max: number): string {
  return translate('board.report.attachCountError', 'A card holds at most {{max}} images.', { max })
}

export function attachSizeError(name: string): string {
  return translate('board.report.attachSizeError', '{{name}} is larger than {{mb}} MB.', {
    name,
    mb: MAX_MB
  })
}

export async function readAppVersion(): Promise<string> {
  try {
    return await window.api.updater.getVersion()
  } catch (err) {
    console.error('Failed to read app version for report:', err)
    return 'unknown'
  }
}

export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error ?? new Error('read failed'))
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.readAsDataURL(file)
  })
}

/** Uploads one by one; a failure skips that image and the card stays. */
export async function uploadImages(
  taskId: string,
  images: PendingImage[]
): Promise<{ attached: string[]; failed: number }> {
  const attached: string[] = []
  let failed = 0
  for (const image of images) {
    try {
      const record = await window.api.vertexTasks.addAttachment(taskId, {
        name: image.name,
        mime: image.mime,
        dataBase64: image.dataBase64
      })
      if (record) {
        attached.push(record.path)
      } else {
        failed += 1
      }
    } catch (err) {
      console.error('Failed to attach image:', err)
      failed += 1
    }
  }
  return { attached, failed }
}
