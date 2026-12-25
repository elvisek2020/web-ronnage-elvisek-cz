import type { ChestSnapshot } from '@ronnage/shared';
import { defineComponent } from '../../core';

/**
 * M6.5: the chests a character has open at a keeper, as the DB has them (never optimistic). It comes with the first reading and
 * goes with the conversation. Things of a chest are only here, never in `Inventory`.
 */
export interface ChestView {
  own: ChestSnapshot;
  shared: ChestSnapshot;
}
export const ChestView = defineComponent<ChestView>('chest.view');
