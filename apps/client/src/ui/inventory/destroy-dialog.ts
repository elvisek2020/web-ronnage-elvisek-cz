/**
 * M5 (docs/milestones/M5.md §10.2): „Zničit předmět?“ – the confirmation before `item_destroy`.
 * An overlay above the character window (Esc or „Ponechat“ closes it, nothing is sent);
 * „Zničit“ sends the intent and closes. The cancel button has the focus first.
 */
import type { Translate } from '../../i18n/translator';
import { itemArt } from '../art-icon';
import { button, el } from '../dom';
import type { OverlayHandle, OverlayHost } from '../overlay';

export interface DestroyDialogOptions {
  t: Translate;
  overlays: OverlayHost;
  /** Translated item name. */
  name: string;
  qty: number;
  /** M4.15: the painted icon; `icon` is the vector icon of the content. */
  itemId: string;
  icon: string;
  /** `#rrggbb` of the name (rarity). */
  color: string;
  confirm: () => void;
}

export function openDestroyDialog(options: DestroyDialogOptions): OverlayHandle {
  const { t } = options;
  let handle: OverlayHandle | null = null;
  const cancel = button(
    t('ui.inventory.destroy_cancel'),
    () => handle?.close(),
    'button button--primary',
  );
  cancel.setAttribute('data-autofocus', '');
  const confirm = button(
    t('ui.inventory.destroy_confirm'),
    () => {
      options.confirm();
      handle?.close();
    },
    'button button--danger',
  );
  const name = el('strong', { className: 'destroy-dialog__name', text: options.name });
  name.style.setProperty('--rarity-color', options.color);
  const art = el(
    'span',
    { className: 'destroy-dialog__icon' },
    itemArt(options.itemId, options.icon),
  );
  art.style.setProperty('--rarity-color', options.color);
  const content = el(
    'section',
    { className: 'shell-panel destroy-dialog' },
    el('h2', { className: 'shell-panel__title', text: t('ui.inventory.destroy_title') }),
    el('div', { className: 'destroy-dialog__item' }, art, name),
    el('p', {
      className: 'destroy-dialog__text',
      text: t('ui.inventory.destroy_text', { qty: options.qty, name: options.name }),
    }),
    el('div', { className: 'shell-panel__actions destroy-dialog__actions' }, cancel, confirm),
  );
  handle = options.overlays.open({
    content,
    label: t('ui.inventory.destroy_title'),
    variant: 'menu',
  });
  return handle;
}
