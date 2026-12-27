import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { getBoard, type BoardCardOf } from '@/store/slices/board'
import {
  type BoardWebTilePopupEvent,
  WEB_TILE_POPUP_SIBLING_CAP
} from '../../../../../shared/board-web-tile-popup'
import { duplicateSpot } from '../board-route/board-duplicate-spot'

/**
 * A sibling tile for a popup the page opened: same size, device and session,
 * placed beside the source. Returns the new card id, or null when the source
 * already has WEB_TILE_POPUP_SIBLING_CAP popup tiles (a toast says so).
 */
export function openWebTilePopupSibling(
  worktreeId: string,
  source: BoardCardOf<'web'>,
  event: Pick<BoardWebTilePopupEvent, 'url'>
): string | null {
  const state = useAppStore.getState()
  const cards = getBoard(state, worktreeId).cards
  const siblings = cards.filter((c) => c.kind === 'web' && c.popupOf === source.id).length
  if (siblings >= WEB_TILE_POPUP_SIBLING_CAP) {
    toast.warning(
      translate(
        'board.web.popupCap',
        '{{title}} opened too many popups. Close some to allow more.',
        {
          title: source.title
        }
      )
    )
    return null
  }
  const spot = duplicateSpot(
    source,
    cards.map(({ x, y, w, h }) => ({ x, y, w, h }))
  )
  return state.addCard(worktreeId, {
    kind: 'web',
    title: translate('board.web.popupTitle', 'Popup'),
    url: event.url,
    popupOf: source.id,
    x: spot.x,
    y: spot.y,
    w: source.w,
    h: source.h,
    ...(source.device ? { device: source.device } : {}),
    ...(source.session ? { session: source.session } : {})
  })
}
