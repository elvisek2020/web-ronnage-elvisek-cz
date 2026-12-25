/**
 * M4.7 chat settings overlay (docs/milestones/M4.7.md §10.4): font size (12/14/16 px), speech
 * bubbles on/off, profanity masking on/off (stored under `ronnage.chat.v1`) and the account's
 * block list from `block_list` with "Odblokovat" per entry (`{count} z {max}`). Changes apply at
 * once. Centred overlay: Esc closes it.
 */
import type { ChatController } from '../../chat/chat-controller';
import { CHAT_FONT_SIZES, type ChatSettingsStore } from '../../chat/chat-settings';
import type { Translate } from '../../i18n/translator';
import { button, el } from '../dom';
import type { OverlayHandle, OverlayHost } from '../overlay';
import { fixedShellPanel } from '../shell-panel';

export interface ChatSettingsPanelOptions {
  t: Translate;
  overlays: OverlayHost;
  controller: ChatController;
  settings: ChatSettingsStore;
  /** Opened by a mouse/touch click: the focus is not left on the gear afterwards. */
  viaPointer: boolean;
}

let panelCounter = 0;

function toggle(text: string, checked: boolean, onChange: (checked: boolean) => void) {
  const input = el('input', { className: 'settings__checkbox', attrs: { type: 'checkbox' } });
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  const label = el(
    'label',
    { className: 'settings__toggle' },
    input,
    el('span', { className: 'settings__toggle-text', text }),
  );
  return { input, label };
}

export function openChatSettings(options: ChatSettingsPanelOptions): OverlayHandle {
  const { t, controller, settings } = options;
  const id = `chat-settings-${++panelCounter}`;
  let handle: OverlayHandle | null = null;
  const current = settings.get();

  const sizes = CHAT_FONT_SIZES.map((size) => {
    const radio = el('input', {
      attrs: { type: 'radio', name: `${id}-font`, value: size },
    });
    radio.checked = current.fontSize === size;
    radio.addEventListener('change', () => {
      if (radio.checked) settings.update({ fontSize: size });
    });
    return el(
      'label',
      { className: 'chat-settings__choice' },
      radio,
      el('span', { text: t(`ui.chat.font_${size}`) }),
    );
  });
  const fontSize = el(
    'fieldset',
    { className: 'chat-settings__group' },
    el('legend', { className: 'field__label', text: t('ui.chat.settings_font_size') }),
    el('div', { className: 'chat-settings__choices' }, ...sizes),
  );
  const bubbles = toggle(t('ui.chat.settings_bubbles'), current.bubbles, (checked) =>
    settings.update({ bubbles: checked }),
  );
  const profanity = toggle(t('ui.chat.settings_profanity'), current.profanityFilter, (checked) =>
    settings.update({ profanityFilter: checked }),
  );

  const blockedCount = el('span', { className: 'chat-settings__count' });
  const blockedList = el('ul', { className: 'chat-settings__blocked' });
  const blockedEmpty = el('p', {
    className: 'panel__note',
    text: t('ui.chat.settings_blocked_empty'),
  });
  const renderBlocks = () => {
    const { entries, max } = controller.blockList;
    blockedCount.textContent = t('ui.chat.settings_blocked_count', {
      count: entries.length,
      max,
    });
    blockedEmpty.hidden = entries.length > 0;
    blockedList.replaceChildren(
      ...entries.map((entry) =>
        el(
          'li',
          { className: 'chat-settings__blocked-item' },
          el('span', { className: 'chat-settings__blocked-name', text: entry.name }),
          button(
            t('ui.chat.unblock'),
            () => void controller.unblock(entry.name),
            'button button--small',
          ),
        ),
      ),
    );
  };
  renderBlocks();
  const unsubscribeBlocks = controller.onBlockList(renderBlocks);

  const close = button(
    t('ui.chat.settings_close'),
    () => handle?.close(),
    'button button--primary',
  );
  const body = el(
    'div',
    {},
    fontSize,
    el('div', { className: 'chat-settings__toggles' }, bubbles.label, profanity.label),
    el(
      'div',
      { className: 'chat-settings__group' },
      el(
        'h3',
        { className: 'chat-settings__subtitle' },
        el('span', { text: t('ui.chat.settings_blocked_title') }),
        blockedCount,
      ),
      blockedEmpty,
      blockedList,
    ),
  );
  const content = fixedShellPanel(
    'chat-settings',
    body,
    el('h2', { className: 'shell-panel__title', text: t('ui.chat.settings_title') }),
    body,
    el('div', { className: 'shell-panel__actions' }, close),
  );

  handle = options.overlays.open({
    content,
    label: t('ui.chat.settings_title'),
    variant: 'center',
    onClose: () => {
      unsubscribeBlocks();
      const active = document.activeElement;
      if (options.viaPointer && active instanceof HTMLElement && active.closest('.chat')) {
        active.blur();
      }
    },
  });
  return handle;
}
