/**
 * M4.7 chat panel (docs/milestones/M4.7.md §10.2): bottom-left, semi-transparent; tabs with
 * unread badges, the line list (scroll lock, "Nové zprávy ↓"), the channel pill, the input and the
 * settings button. Renders `ChatController.model`; every text goes through `textContent` (names
 * are `<button class="chat__name">`). The input is "open" while it has the focus: Enter sends
 * (empty closes), Esc closes keeping the draft, ↑/↓ browse the last sent lines. Game keys never
 * fire while it has the focus (the world input ignores text entries, the M4.4 Esc listener leaves
 * Esc in a text entry to it).
 */
import { CHAT_LIMITS } from '@ronnage/protocol';
import type { ChatController } from '../../chat/chat-controller';
import {
  CHAT_TABS,
  isNearBottom,
  ScrollLock,
  type ChatLine,
  type ChatModelChange,
  type ChatTab,
} from '../../chat/chat-model';
import type { ChatSettingsStore } from '../../chat/chat-settings';
import type { StickyChannel } from '../../chat/slash-commands';
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import { icon } from '../icons';

export interface ChatPanelOptions {
  t: Translate;
  controller: ChatController;
  settings: ChatSettingsStore;
  /** Click on a character name in a line (`viaPointer`: mouse/touch, not keyboard). */
  openContextMenu: (name: string, viaPointer: boolean) => void;
  /** The gear button. */
  openSettings: (viaPointer: boolean) => void;
}

export interface ChatPanel {
  readonly element: HTMLElement;
  /**
   * Focuses the input. `prefill` replaces the text when `replace` (Šeptat), else it is only put
   * into an empty input (`/`). Nothing happens while the chat is muted.
   */
  open(prefill?: string, replace?: boolean): void;
  /** The input has the focus. */
  readonly isOpen: boolean;
  destroy(): void;
}

/** Badges show at most this number. */
const BADGE_MAX = 99;
/** Longest wait of one mute re-check timer (setTimeout limit). */
const MAX_TIMER_MS = 2 ** 31 - 1;

let panelCounter = 0;

/** `HH:MM` of a line (local time). */
const timeFormat = new Intl.DateTimeFormat('cs', { hour: '2-digit', minute: '2-digit' });

/** The first `max` code points of `text`. */
export function clampCodePoints(text: string, max: number): string {
  const points = [...text];
  return points.length <= max ? text : points.slice(0, max).join('');
}

/** The channel pill text. */
export function stickyLabel(t: Translate, sticky: StickyChannel): string {
  return sticky.channel === 'whisper'
    ? t('ui.chat.channel_whisper', { name: sticky.to })
    : t(sticky.channel === 'say' ? 'ui.chat.channel_say' : 'ui.chat.channel_zone');
}

export function createChatPanel(options: ChatPanelOptions): ChatPanel {
  const { t, controller, settings } = options;
  const model = controller.model;
  const id = `chat-${++panelCounter}`;
  const lock = new ScrollLock();

  // --- tabs ----------------------------------------------------------------------------------
  const tabButtons = new Map<ChatTab, { button: HTMLButtonElement; badge: HTMLElement }>();
  const tablist = el('div', {
    className: 'chat__tabs',
    attrs: { role: 'tablist', 'aria-label': t('ui.chat.panel_label') },
  });
  for (const tab of CHAT_TABS) {
    const badge = el('span', { className: 'chat__badge', attrs: { 'aria-hidden': 'true' } });
    badge.hidden = true;
    const button = el(
      'button',
      {
        className: `chat__tab chat__tab--${tab}`,
        attrs: { type: 'button', role: 'tab', 'aria-controls': `${id}-list` },
      },
      el('span', { className: 'chat__tab-label', text: t(`ui.chat.tab_${tab}`) }),
      badge,
    );
    button.addEventListener('click', (event) => {
      model.setActive(tab);
      // A mouse click must not leave the focus on the tab (Enter would click it again).
      if (event.detail > 0) button.blur();
    });
    tabButtons.set(tab, { button, badge });
    tablist.append(button);
  }

  // --- list ----------------------------------------------------------------------------------
  const list = el('ol', {
    className: 'chat__list',
    attrs: { id: `${id}-list`, role: 'log', 'aria-live': 'polite', tabindex: '-1' },
  });
  const empty = el('p', { className: 'chat__empty', text: t('ui.chat.journal_empty') });
  empty.hidden = true;
  const jump = el('button', {
    className: 'chat__jump',
    text: t('ui.chat.new_messages'),
    attrs: { type: 'button' },
  });
  jump.hidden = true;
  const body = el('div', { className: 'chat__body' }, list, empty, jump);

  // --- input bar -----------------------------------------------------------------------------
  const channel = el('button', {
    className: 'chat__channel',
    attrs: { type: 'button', title: t('ui.chat.channel_label') },
  });
  const input = el('input', {
    className: 'chat__input',
    attrs: {
      id: `${id}-input`,
      type: 'text',
      autocomplete: 'off',
      spellcheck: 'true',
      enterkeyhint: 'send',
      'aria-label': t('ui.chat.input_label'),
      // Raw cap (UTF-16 units); the code point limit is enforced on input.
      maxlength: String(CHAT_LIMITS.maxTextCodePoints * 4),
    },
  });
  const gear = el(
    'button',
    {
      className: 'chat__gear',
      attrs: {
        type: 'button',
        'aria-haspopup': 'dialog',
        'aria-label': t('ui.chat.settings_open'),
        title: t('ui.chat.settings_open'),
      },
    },
    icon('gear'),
  );
  const bar = el('div', { className: 'chat__bar' }, channel, input, gear);

  const element = el(
    'section',
    { className: 'chat', attrs: { 'aria-label': t('ui.chat.panel_label') } },
    tablist,
    body,
    bar,
  );

  // --- rendering -----------------------------------------------------------------------------
  const nameButton = (name: string, text: string): HTMLElement => {
    if (controller.isOwnName(name)) {
      return el('span', { className: 'chat__name chat__name--own', text });
    }
    const button = el('button', {
      className: 'chat__name',
      text,
      attrs: { type: 'button', 'aria-haspopup': 'dialog' },
    });
    button.dataset.name = name;
    return button;
  };

  const renderLine = (line: ChatLine, tab: ChatTab): HTMLElement => {
    const item = el('li', { className: `chat__line chat__line--${line.kind}` });
    const time = timeFormat.format(line.ts);
    if (line.kind !== 'chat') {
      if (line.kind === 'system' && tab === 'all') {
        item.append(el('span', { className: 'chat__prefix', text: t('ui.chat.prefix_system') }));
        item.append(' ');
      }
      if (line.kind === 'local' && line.tone === 'error') item.classList.add('chat__line--error');
      item.append(el('span', { className: 'chat__text', text: t(line.i18nKey, line.params) }));
      item.title = time;
      return item;
    }
    const { message, own } = line;
    item.classList.add(`chat__line--${message.channel}`);
    if (own) item.classList.add('chat__line--own');
    if (message.staff) {
      item.append(
        el('span', {
          className: `chat__staff chat__staff--${message.staff}`,
          text: t(message.staff === 'gm' ? 'ui.chat.staff_gm' : 'ui.chat.staff_admin'),
        }),
        ' ',
      );
    }
    if (message.channel === 'whisper') {
      // Own echo: "[Šepot pro Jméno]" (click = the recipient), incoming "[Šepot od Jméno]".
      const other = own && message.toName ? message.toName : message.fromName;
      const key =
        own && message.toName ? 'ui.chat.prefix_whisper_to' : 'ui.chat.prefix_whisper_from';
      item.append(nameButton(other, t(key, { name: other })));
    } else {
      if (tab === 'all') {
        const key = message.channel === 'say' ? 'ui.chat.prefix_say' : 'ui.chat.prefix_zone';
        item.append(el('span', { className: 'chat__prefix', text: t(key) }), ' ');
      }
      item.append(nameButton(message.fromName, message.fromName));
    }
    const shown = controller.displayText(message.text);
    item.append(': ', el('span', { className: 'chat__text', text: shown }));
    item.title = shown === message.text ? time : `${time} · ${t('ui.chat.masked_hint')}`;
    return item;
  };

  const scrollToBottom = () => {
    list.scrollTop = list.scrollHeight;
  };

  const refreshEmpty = () => {
    empty.hidden = !(model.activeTab === 'journal' && model.linesOf('journal').length === 0);
  };

  const renderAll = () => {
    const tab = model.activeTab;
    list.replaceChildren(...model.linesOf(tab).map((line) => renderLine(line, tab)));
    lock.jump();
    jump.hidden = true;
    refreshEmpty();
    scrollToBottom();
  };

  const refreshTabs = () => {
    for (const [tab, { button, badge }] of tabButtons) {
      const active = tab === model.activeTab;
      const count = model.unreadOf(tab);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
      button.classList.toggle('chat__tab--active', active);
      button.classList.toggle('chat__tab--alert', tab === 'whisper' && count > 0);
      badge.hidden = count === 0;
      badge.textContent = count > BADGE_MAX ? `${BADGE_MAX}+` : String(count);
      const label = t(`ui.chat.tab_${tab}`);
      button.setAttribute(
        'aria-label',
        count > 0 ? `${label}, ${t('ui.chat.unread', { count })}` : label,
      );
    }
  };

  const onChange = (change: ChatModelChange) => {
    if (change.type === 'active') {
      refreshTabs();
      renderAll();
      return;
    }
    if (change.type === 'unread') {
      refreshTabs();
      return;
    }
    const tab = model.activeTab;
    if (!change.tabs.includes(tab)) return;
    const atBottom = isNearBottom(list.scrollTop, list.scrollHeight, list.clientHeight);
    lock.scrolled(atBottom);
    if (change.dropped.includes(tab)) list.firstElementChild?.remove();
    list.append(renderLine(change.line, tab));
    refreshEmpty();
    if (lock.appended() === 'scroll') scrollToBottom();
    else jump.hidden = false;
  };
  const unsubscribeModel = model.subscribe(onChange);

  list.addEventListener('scroll', () => {
    lock.scrolled(isNearBottom(list.scrollTop, list.scrollHeight, list.clientHeight));
    if (!lock.hasUnseen) jump.hidden = true;
  });
  jump.addEventListener('click', () => {
    lock.jump();
    jump.hidden = true;
    scrollToBottom();
  });
  list.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    const button = target?.closest<HTMLElement>('button.chat__name');
    const name = button?.dataset.name;
    if (name) options.openContextMenu(name, event.detail > 0);
  });

  // --- channel pill and settings -------------------------------------------------------------
  const refreshChannel = (sticky: StickyChannel) => {
    channel.textContent = stickyLabel(t, sticky);
    channel.dataset.channel = sticky.channel;
  };
  refreshChannel(controller.sticky);
  const unsubscribeSticky = controller.onSticky(refreshChannel);
  channel.addEventListener('click', (event) => {
    controller.cycleChannel();
    if (event.detail > 0) channel.blur();
  });
  gear.addEventListener('click', (event) => options.openSettings(event.detail > 0));

  let maskSetting = settings.get().profanityFilter;
  const applySettings = () => {
    const current = settings.get();
    if (element.dataset.font !== current.fontSize) {
      element.dataset.font = current.fontSize;
      // Taller lines: keep a pinned list at its end.
      if (lock.atBottom) scrollToBottom();
    }
    if (current.profanityFilter !== maskSetting) {
      maskSetting = current.profanityFilter;
      renderAll();
    }
  };
  applySettings();
  const unsubscribeSettings = settings.subscribe(applySettings);

  // --- input ---------------------------------------------------------------------------------
  let muteTimer: ReturnType<typeof setTimeout> | null = null;
  const placeholder = () => {
    if (input.disabled) {
      const until = controller.status.mutedUntil;
      return until === 0 || until === null
        ? t('ui.chat.input_muted_permanent')
        : t('ui.chat.input_muted', { until });
    }
    return t(
      document.activeElement === input ? 'ui.chat.input_placeholder' : 'ui.chat.input_closed_hint',
    );
  };
  const refreshMute = () => {
    if (muteTimer) clearTimeout(muteTimer);
    muteTimer = null;
    const muted = controller.mutedAt();
    if (muted && document.activeElement === input) input.blur();
    input.disabled = muted;
    element.classList.toggle('chat--muted', muted);
    input.placeholder = placeholder();
    const until = controller.status.mutedUntil;
    if (muted && until !== null && until > 0) {
      muteTimer = setTimeout(refreshMute, Math.min(MAX_TIMER_MS, until - Date.now() + 50));
    }
  };
  refreshMute();
  const unsubscribeStatus = controller.onStatus(refreshMute);

  input.addEventListener('focus', () => {
    element.dataset.open = 'true';
    input.placeholder = placeholder();
  });
  input.addEventListener('blur', () => {
    delete element.dataset.open;
    controller.history.reset();
    input.placeholder = placeholder();
  });
  input.addEventListener('input', () => {
    const clamped = clampCodePoints(input.value, CHAT_LIMITS.maxTextCodePoints);
    if (clamped !== input.value) input.value = clamped;
  });
  const setValue = (value: string) => {
    input.value = value;
    input.setSelectionRange(value.length, value.length);
  };
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    switch (event.key) {
      case 'Enter': {
        event.preventDefault();
        const outcome = controller.submit(input.value);
        if (outcome.clear) {
          input.value = '';
          input.blur();
        }
        return;
      }
      case 'Escape':
        // The M4.4 Esc listener leaves Esc in a text entry to the field (nothing else is open).
        event.preventDefault();
        input.blur();
        return;
      case 'ArrowUp': {
        const previous = controller.history.previous(input.value);
        if (previous !== null) {
          event.preventDefault();
          setValue(previous);
        }
        return;
      }
      case 'ArrowDown': {
        const next = controller.history.next();
        if (next !== null) {
          event.preventDefault();
          setValue(next);
        }
        return;
      }
    }
  });

  refreshTabs();
  renderAll();

  return {
    element,
    get isOpen() {
      return document.activeElement === input;
    },
    open(prefill = '', replace = false) {
      if (input.disabled) return;
      if (prefill !== '' && (replace || input.value === '')) input.value = prefill;
      input.focus();
      setValue(input.value);
    },
    destroy() {
      if (muteTimer) clearTimeout(muteTimer);
      unsubscribeModel();
      unsubscribeSticky();
      unsubscribeSettings();
      unsubscribeStatus();
    },
  };
}
