import type { ReactNode, RefObject } from 'react'
import { ArrowLeft, ArrowRight, Globe, RotateCw } from 'lucide-react'
import { translate } from '@/i18n/i18n'

const NAV_BUTTON =
  'flex size-7 items-center justify-center rounded-full text-[var(--board-text-muted)] hover:bg-[var(--board-panel-2)] disabled:opacity-40'

type WebTileNavigationProps = {
  guest: RefObject<Electron.WebviewTag | null>
  nav: { back: boolean; forward: boolean }
  draft: string
  url: string
  onDraftChange: (value: string) => void
  onNavigate: () => void
  children?: ReactNode
}

export function WebTileNavigation({
  guest,
  nav,
  draft,
  url,
  onDraftChange,
  onNavigate,
  children
}: WebTileNavigationProps): React.JSX.Element {
  return (
    <div className="flex h-10 shrink-0 items-center gap-1 border-b border-[var(--board-panel-border)] px-2">
      <button
        type="button"
        aria-label={translate('board.web.back', 'Back')}
        className={NAV_BUTTON}
        disabled={!nav.back}
        onClick={() => guest.current?.goBack()}
      >
        <ArrowLeft className="size-4" />
      </button>
      <button
        type="button"
        aria-label={translate('board.web.forward', 'Forward')}
        className={NAV_BUTTON}
        disabled={!nav.forward}
        onClick={() => guest.current?.goForward()}
      >
        <ArrowRight className="size-4" />
      </button>
      <button
        type="button"
        aria-label={translate('board.web.reload', 'Reload')}
        title={translate(
          'board.web.reloadHint',
          'Reload · Shift-click for a hard reload (skip cache)'
        )}
        className={NAV_BUTTON}
        onClick={(e) =>
          e.shiftKey ? guest.current?.reloadIgnoringCache() : guest.current?.reload()
        }
      >
        <RotateCw className="size-4" />
      </button>
      <label className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-full bg-[var(--board-panel-2)] px-3">
        <Globe className="size-3.5 shrink-0 text-[var(--board-text-muted)]" />
        <input
          value={draft}
          aria-label={translate('board.web.address', 'Address')}
          placeholder={translate('board.web.placeholder', 'localhost:3000')}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              onNavigate()
            } else if (e.key === 'Escape') {
              onDraftChange(url)
            }
          }}
          className="min-w-0 flex-1 border-0 bg-transparent font-mono text-[12px] text-[var(--board-text)] outline-none placeholder:text-[var(--board-text-muted)]"
        />
      </label>
      {children}
    </div>
  )
}
