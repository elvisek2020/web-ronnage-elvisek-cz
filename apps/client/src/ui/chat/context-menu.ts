/**
 * M4.7 name context menu (docs/milestones/M4.7.md §10.4): opened by a click on a character name
 * in the chat. Šeptat (prefills `/w Jméno `), Blokovat / Odblokovat (by the block list), Nahlásit
 * (report dialog); staff (`chat_status.role` gm/admin) also get the GM quick actions (the server
 * re-checks the role). Hosted as an overlay, so the M4.4 Esc order closes it first.
 */
import type { ChatController } from '../../chat/chat-controller';
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import { bindMenuKeys, type OverlayHandle, type OverlayHost } from '../overlay';

export interface ChatContextMenuOptions {
  t: Translate;
  overlays: OverlayHost;
  controller: ChatController;
  name: string;
  /** Opened by a mouse/touch click: the focus is not left on the name afterwards. */
  viaPointer: boolean;
  /** G1: a guest neither whispers nor reports; blocking somebody whose words he does not want to read stays. */
  silent?: boolean;
  /** "Šeptat": open the chat input with `text`. */
  whisper: (text: string) => void;
  /** "Nahlásit": open the report dialog. */
  report: (name: string) => void;
}

/** Entries of the menu in order (`ui.chat.context_*`, staff also `ui.gm.context_*`). */
export type ChatMenuEntry =
  'whisper' | 'block' | 'unblock' | 'report' | 'gm_mute' | 'gm_kick' | 'gm_teleport' | 'gm_summon';

/**
 * Which entries the menu shows (pure, unit-tested). The GM quick mute needs its length from the
 * content (`canQuickMute`).
 */
export function chatMenuEntries(
  blocked: boolean,
  staff: boolean,
  canQuickMute = true,
  silent = false,
): ChatMenuEntry[] {
  if (silent) return [blocked ? 'unblock' : 'block'];
  const entries: ChatMenuEntry[] = ['whisper', blocked ? 'unblock' : 'block', 'report'];
  if (staff) {
    if (canQuickMute) entries.push('gm_mute');
    entries.push('gm_kick', 'gm_teleport', 'gm_summon');
  }
  return entries;
}

const ENTRY_KEYS: Record<ChatMenuEntry, string> = {
  whisper: 'ui.chat.context_whisper',
  block: 'ui.chat.context_block',
  unblock: 'ui.chat.context_unblock',
  report: 'ui.chat.context_report',
  gm_mute: 'ui.gm.context_mute',
  gm_kick: 'ui.gm.context_kick',
  gm_teleport: 'ui.gm.context_teleport',
  gm_summon: 'ui.gm.context_summon',
};

export function openChatContextMenu(options: ChatContextMenuOptions): OverlayHandle {
  const { t, controller, name } = options;
  let handle: OverlayHandle | null = null;

  const perform = (entry: ChatMenuEntry) => {
    switch (entry) {
      case 'whisper':
        return options.whisper(controller.whisperDraft(name));
      case 'block':
        return void controller.block(name);
      case 'unblock':
        return void controller.unblock(name);
      case 'report':
        return options.report(name);
      case 'gm_mute':
        return void controller.gmQuick('mute', name);
      case 'gm_kick':
        return void controller.gmQuick('kick', name);
      case 'gm_teleport':
        return void controller.gmQuick('teleport_to', name);
      case 'gm_summon':
        return void controller.gmQuick('summon', name);
    }
  };

  const muteMinutes = controller.contextMuteMinutes;
  const entries = chatMenuEntries(
    controller.isBlocked(name),
    controller.staff,
    muteMinutes !== null,
    options.silent,
  );
  const items = entries.map((entry) => {
    const item = el(
      'button',
      {
        className: `chat-menu__item${entry.startsWith('gm_') ? ' chat-menu__item--gm' : ''}`,
        attrs: { type: 'button' },
      },
      el('span', {
        text: t(ENTRY_KEYS[entry], entry === 'gm_mute' ? { minutes: muteMinutes ?? 0 } : undefined),
      }),
    );
    item.addEventListener('click', () => {
      // Close first (focus goes back), then act (the whisper focuses the chat input).
      handle?.close();
      perform(entry);
    });
    return item;
  });
  const list = el('div', { className: 'chat-menu__list' }, ...items);
  const unbindKeys = bindMenuKeys(list, () => items);
  const content = el(
    'section',
    { className: 'chat-menu' },
    el('h2', { className: 'chat-menu__title', text: name }),
    list,
  );

  handle = options.overlays.open({
    content,
    label: t('ui.chat.context_label', { name }),
    variant: 'menu',
    onClose: () => {
      unbindKeys();
      // The overlay returned the focus to the clicked name; after a mouse click Enter must open
      // the chat again instead of re-clicking the name.
      const active = document.activeElement;
      if (options.viaPointer && active instanceof HTMLElement && active.closest('.chat')) {
        active.blur();
      }
    },
  });
  return handle;
}
