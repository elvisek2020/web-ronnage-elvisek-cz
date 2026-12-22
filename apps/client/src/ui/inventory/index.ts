/**
 * M5 inventory UI composition (docs/modules/client-inventory.md): the DOM openers the
 * `InventoryController` gets (panel inside an overlay, destroy confirmation) and the loot toasts.
 */
import type { Translate } from '../../i18n/translator';
import type { DestroyRequest, OpenPanel, PanelRequest } from '../../inventory/inventory-controller';
import type { OverlayHost } from '../overlay';
import { openDestroyDialog } from './destroy-dialog';
import { createInventoryPanel } from './inventory-panel';

export { createLootToasts, type LootToasts } from './loot-toast';

/** Opens the inventory panel as an overlay (Esc / scrim / close button / `I` close it). */
export function inventoryPanelOpener(
  t: Translate,
  overlays: OverlayHost,
): (request: PanelRequest) => OpenPanel {
  return (request) => {
    let handle: { close(): void } | null = null;
    const panel = createInventoryPanel({
      t,
      catalog: request.catalog,
      model: request.model,
      busy: () => request.net.busy,
      viewer: request.viewer,
      close: () => handle?.close(),
      // M4.10: „Na lištu“ and dragging usable items onto the action bar.
      ...(request.hotbar ? { hotbar: request.hotbar } : {}),
      actions: {
        equip: (instanceId) => request.net.equip(instanceId),
        unequip: (slot, toSlot) => request.net.unequip(slot, toSlot),
        move: (from, to) => request.net.move(from, to),
        use: (instanceId) => request.net.use(instanceId),
        destroy: (entry) => request.confirmDestroy(entry),
      },
    });
    const overlay = overlays.open({
      content: panel.element,
      label: t('ui.inventory.title'),
      variant: 'center',
      onClose: () => {
        panel.destroy();
        request.onClosed();
      },
    });
    handle = overlay;
    return { close: () => overlay.close() };
  };
}

/** Opens the destroy confirmation above the panel. */
export function destroyDialogOpener(
  t: Translate,
  overlays: OverlayHost,
): (request: DestroyRequest) => void {
  return (request) => {
    openDestroyDialog({ t, overlays, ...request });
  };
}
