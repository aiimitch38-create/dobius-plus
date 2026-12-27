import {
  DOBIUS_BROWSER_PARTITION,
  DOBIUS_WEB_TILE_PARTITION
} from '../../../../../shared/constants'
import type { BoardCardOf } from '@/store/slices/board'

/** Where a tile's page browses: the private in-memory session unless the card opted into the signed-in one. */
export function webTilePartition(session: BoardCardOf<'web'>['session']): string {
  return session === 'shared' ? DOBIUS_BROWSER_PARTITION : DOBIUS_WEB_TILE_PARTITION
}
