/**
 * M5 inventory UI composition (docs/modules/client-inventory.md): the destroy confirmation the
 * `InventoryController` opens and the loot toasts. M4.14: the items themselves are shown by the
 * character window (`ui/character-window`).
 */
import type { Translate } from '../../i18n/translator';
import type { DestroyRequest } from '../../inventory/inventory-controller';
import type { OverlayHost } from '../overlay';
import { openDestroyDialog } from './destroy-dialog';
import './inventory.css';

export { createLootToasts, type LootToasts } from './loot-toast';

/** Opens the destroy confirmation above the character window. */
export function destroyDialogOpener(
  t: Translate,
  overlays: OverlayHost,
): (request: DestroyRequest) => void {
  return (request) => {
    openDestroyDialog({ t, overlays, ...request });
  };
}
