import type { CSSProperties, RefObject } from 'react'
import { translate } from '@/i18n/i18n'
import { WEB_TILE_ID_ATTRIBUTE } from '../agent-presence/agent-cursor-mapping'

type WebTilePageViewportProps = {
  onBody: (node: HTMLDivElement | null) => void
  guestContainer: RefObject<HTMLDivElement | null>
  cardId: string
  emulated: boolean
  frameStyle: CSSProperties
  glance: boolean
  thumbnail: string | null
  error: string | null
  waiting: boolean
  url: string
}

export function WebTilePageViewport({
  onBody,
  guestContainer,
  cardId,
  emulated,
  frameStyle,
  glance,
  thumbnail,
  error,
  waiting,
  url
}: WebTilePageViewportProps): React.JSX.Element {
  return (
    <div
      ref={onBody}
      // Why: clip, not hidden: a hidden box can still be scrolled by focus reveal, moving the page under a click.
      className={`relative min-h-0 min-w-0 flex-1 overflow-clip ${emulated ? 'bg-[var(--board-panel-2)]' : 'bg-[var(--board-panel)]'}`}
    >
      <div
        ref={guestContainer}
        // Why: the cursor overlay finds this tile's webview by card id to map guest px to the screen.
        {...{ [WEB_TILE_ID_ATTRIBUTE]: cardId }}
        className={
          emulated
            ? 'absolute overflow-clip bg-[var(--board-panel)] shadow-(--board-shadow)'
            : 'absolute'
        }
        style={frameStyle}
      />
      {glance && (
        // Why: a shield over the guest so a zoomed-out click selects the card
        // instead of landing in the page; shows the still when one exists,
        // otherwise the live page shows through.
        <div
          data-board-card-glance
          data-board-web-glance
          className="absolute cursor-zoom-in overflow-clip select-none"
          style={frameStyle}
        >
          {thumbnail ? (
            <img
              src={thumbnail}
              alt=""
              draggable={false}
              className="size-full object-cover object-top-left"
            />
          ) : null}
        </div>
      )}
      {(error || waiting || !url) && (
        <div className="absolute inset-0 flex items-center justify-center bg-[var(--board-panel)]/85 p-4 text-center text-[13px] text-[var(--board-text-muted)]">
          {waiting
            ? translate('board.web.waiting', 'Waiting for the dev server to start…')
            : (error ?? translate('board.web.empty', 'Type an address above to load a page.'))}
        </div>
      )}
    </div>
  )
}
