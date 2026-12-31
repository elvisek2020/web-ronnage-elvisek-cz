/**
 * M4.7 chat panel (docs/milestones/M4.7.md §10.2): bottom-left, semi-transparent; tabs with
 * unread badges, the line list (scroll lock, "Nové zprávy ↓"), the channel pill, the input and the
 * settings button. Renders `ChatController.model`; every text goes through `textContent` (names
 * are `<button class="chat__name">`). The input is "open" while it has the focus: Enter sends
 * (empty closes), Esc closes keeping the draft, ↑/↓ browse the last sent lines. Game keys never
 * fire while it has the focus (the world input ignores text entries, the M4.4 Esc listener leaves
 * Esc in a text entry to it).
 *
 * Chat collapse (M4.8.1, `chat-collapse.ts`): the header button (and the
 * `chat_toggle` key, bound in `index.ts`) hides the panel to a small tab bottom-left with the
 * badge of lines that arrived meanwhile; the tab shows it again. While hidden, opening the input
 * (Enter, `/`, Šeptat) shows the panel temporarily ("peek"); a send, Esc or the focus leaving the
 * panel hides it again.
 *
 * M6.7: under fingers the hidden panel is its input line, not the tab (`chat--line`). A tap into the line peeks, the
 * button at its end shows and hides the panel for good, always in the same place. The open panel stands over the large bar;
 * the button stays under it.
 *
 * M4.13: the panel is bigger; its size is fixed by CSS (gauges.css `--chat-w`, hud-layout.css
 * `--chat-h`; the player cannot resize it) and a list at its end stays there when it changes.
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
import { isPhoneMode } from '../../input/phone-mode';
import { isTouchMode, whenTouch } from '../../input/touch-mode';
import { WORLD_THROUGH_ATTRIBUTE } from '../../input/world-through';
import { el } from '../dom';
import { icon } from '../icons';
import { chatIcon } from './chat-icons';
import {
  collapsedBadgeText,
  countsAsUnseen,
  pressLeavesPanel,
  type ChatCollapseModel,
} from './chat-collapse';

export interface ChatPanelOptions {
  t: Translate;
  controller: ChatController;
  settings: ChatSettingsStore;
  /** Click on a character name in a line (`viaPointer`: mouse/touch, not keyboard). */
  openContextMenu: (name: string, viaPointer: boolean) => void;
  /** The gear button. */
  openSettings: (viaPointer: boolean) => void;
  /** Collapse state (hide to the tab, peek while typing). */
  collapse: ChatCollapseModel;
  /** G1: nobody writes here (a guest): his sentence instead of channel and input. */
  silent?: boolean;
  /** Display text of the first `chat_toggle` key, null when unbound (button titles). */
  toggleKeyText: () => string | null;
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
  /**
   * M6: a dialogue or shop stands over the panel: lines cut off by its frame only disturb, so list
   * and tabs fade out and the input line counts what arrived. Typing brings the list back.
   */
  setCovered(covered: boolean): void;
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
  const { t, controller, settings, collapse } = options;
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

  // --- header and collapsed tab ---------------------------------------------------------------
  const collapseButton = el(
    'button',
    {
      className: 'chat__collapse',
      attrs: { type: 'button', 'aria-expanded': 'true', 'aria-controls': `${id}-content` },
    },
    chatIcon('collapse'),
  );
  const head = el('div', { className: 'chat__head' }, tablist, collapseButton);
  const collapsedBadge = el('span', {
    className: 'chat__badge chat__collapsed-badge',
    attrs: { 'aria-hidden': 'true' },
  });
  collapsedBadge.hidden = true;
  const collapsedTab = el(
    'button',
    {
      className: 'chat__collapsed',
      attrs: { type: 'button', 'aria-expanded': 'false', 'aria-controls': `${id}-content` },
    },
    chatIcon('bubble'),
    el('span', { className: 'chat__collapsed-label', text: t('ui.chat.collapsed_tab') }),
    collapsedBadge,
  );
  collapsedTab.hidden = true;

  // --- list ----------------------------------------------------------------------------------
  // M4.13: the empty part above the lines lets the mouse through to the world.
  const list = el('ol', {
    className: 'chat__list',
    attrs: {
      id: `${id}-list`,
      role: 'log',
      'aria-live': 'polite',
      tabindex: '-1',
      [WORLD_THROUGH_ATTRIBUTE]: '',
    },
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
  const waiting = el('span', { className: 'chat__badge chat__waiting' });
  waiting.hidden = true;
  const { silent = false } = options;
  const bar = silent
    ? el(
        'div',
        { className: 'chat__bar chat__bar--silent' },
        // The folded chat of a smaller iPad cuts it: a finger that rests on it reads the whole sentence.
        el('p', {
          className: 'chat__silent',
          text: t('ui.guest.chat'),
          attrs: { title: t('chat.rejected.guest') },
        }),
        waiting,
        gear,
      )
    : el('div', { className: 'chat__bar' }, channel, input, waiting, gear);
  /** Only under fingers: shows and hides the panel at the end of the line, with the count of unseen lines. */
  let fold: { button: HTMLButtonElement; badge: HTMLElement; word: HTMLElement } | null = null;
  const foldButton = () => {
    if (fold) return fold;
    const badge = el('span', { className: 'chat__badge', attrs: { 'aria-hidden': 'true' } });
    // Seen where the panel stands over the bar and this button has the place of its line (chat.css).
    const word = el('span', { className: 'chat__fold-word', text: t('ui.chat.collapse') });
    const button = el('button', {
      className: 'chat__fold',
      attrs: { type: 'button', 'aria-controls': `${id}-content`, 'data-hud-solid': '' },
    });
    button.addEventListener('click', (event) => {
      if (event.detail > 0) button.blur();
      // Folded, the line would keep the keyboard on the screen.
      if (collapse.expanded) input.blur();
      collapse.toggle();
    });
    bar.append(button);
    fold = { button, badge, word };
    return fold;
  };

  const content = el(
    'div',
    { className: 'chat__content', attrs: { id: `${id}-content` } },
    head,
    body,
    bar,
  );
  const element = el(
    'section',
    { className: 'chat', attrs: { 'aria-label': t('ui.chat.panel_label') } },
    content,
    collapsedTab,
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

  // M4.13: the panel's height follows the window (styles/hud-layout.css `--chat-h`). Until the
  // resize observer has seen a new height, the scroll position says nothing about what the player
  // did (a lower list just ends further down), so the lock keeps its state.
  let listHeight = 0;
  /** Has the list a layout? */
  const listShown = () => !content.hidden && !body.hidden;
  const syncLock = () => {
    if (listResize !== null && list.clientHeight !== listHeight) return;
    lock.scrolled(isNearBottom(list.scrollTop, list.scrollHeight, list.clientHeight));
  };
  const scrollToBottom = () => {
    list.scrollTop = list.scrollHeight;
  };
  // M4.13: a list full of lines has no empty part to see the world through (the same test as
  // `isWorldThrough`), so it gets the dense background.
  const syncFull = () => {
    if (!listShown()) return;
    element.classList.toggle('chat--full', list.scrollHeight > list.clientHeight);
  };

  // A list at its end stays there when its height changes (M4.13). A hidden list (collapsed chat)
  // has no layout, `renderCollapse` scrolls it when it is shown.
  const onListResize = () => {
    listHeight = list.clientHeight;
    if (!listShown()) return;
    syncFull();
    const near = isNearBottom(list.scrollTop, list.scrollHeight, list.clientHeight);
    if (lock.resized(near) === 'scroll') scrollToBottom();
    else if (!lock.hasUnseen) jump.hidden = true;
  };
  const listResize =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onListResize);
  listResize?.observe(list);

  const refreshEmpty = () => {
    empty.hidden = !(model.activeTab === 'journal' && model.linesOf('journal').length === 0);
  };

  const renderAll = () => {
    const tab = model.activeTab;
    list.replaceChildren(...model.linesOf(tab).map((line) => renderLine(line, tab)));
    lock.jump();
    jump.hidden = true;
    refreshEmpty();
    syncFull();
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

  // M6: lines that arrived behind a window.
  let covered = false;
  let missed = 0;
  const setMissed = (count: number) => {
    missed = count;
    const badge = collapsedBadgeText(count);
    waiting.hidden = badge === '';
    waiting.textContent = badge;
    waiting.title = count > 0 ? t('ui.chat.unread', { count }) : '';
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
    collapse.lineAdded(change.line);
    if (covered && document.activeElement !== input && countsAsUnseen(change.line)) {
      setMissed(missed + 1);
    }
    const tab = model.activeTab;
    if (!change.tabs.includes(tab)) return;
    // A hidden list has no layout (it is shown scrolled to its end again, `renderCollapse`).
    if (listShown()) syncLock();
    if (change.dropped.includes(tab)) list.firstElementChild?.remove();
    list.append(renderLine(change.line, tab));
    refreshEmpty();
    syncFull();
    if (lock.appended() === 'scroll') scrollToBottom();
    else jump.hidden = false;
  };
  const unsubscribeModel = model.subscribe(onChange);

  list.addEventListener('scroll', () => {
    syncLock();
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
  // M6.7: another channel in the middle of a sentence; without the focus the software keyboard would go.
  channel.addEventListener('mousedown', (event) => {
    if (isTouchMode() && document.activeElement === input) event.preventDefault();
  });
  gear.addEventListener('click', (event) => options.openSettings(event.detail > 0));

  let maskSetting = settings.get().profanityFilter;
  const applySettings = () => {
    const current = settings.get();
    if (element.dataset.font !== current.fontSize) {
      element.dataset.font = current.fontSize;
      syncFull();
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

  // --- collapse ------------------------------------------------------------------------------
  const refreshCollapseTitles = () => {
    const key = options.toggleKeyText();
    collapseButton.setAttribute('aria-label', t('ui.chat.collapse'));
    collapseButton.title =
      key === null ? t('ui.chat.collapse') : t('ui.chat.collapse_title', { key });
    collapsedTab.title = key === null ? t('ui.chat.expand') : t('ui.chat.expand_title', { key });
  };
  const renderCollapse = () => {
    const state = collapse.snapshot();
    // Keyboard focus inside a part that is about to hide moves to its counterpart.
    const active = typeof document === 'undefined' ? null : document.activeElement;
    const focusInContent = active !== null && content.contains(active);
    const focusOnTab = active === collapsedTab;
    const wasExpanded = listShown();
    const touch = isTouchMode();
    const line = touch && !state.expanded;
    content.hidden = !state.expanded && !line;
    head.hidden = line;
    body.hidden = line;
    collapsedTab.hidden = state.expanded || line;
    element.classList.toggle('chat--collapsed', !state.expanded);
    element.classList.toggle('chat--line', line);
    element.classList.toggle('chat--peek', state.peeking);
    const badge = collapsedBadgeText(state.unseen);
    collapsedBadge.hidden = badge === '';
    collapsedBadge.textContent = badge;
    collapsedTab.classList.toggle('chat__collapsed--unread', state.unseen > 0);
    collapsedTab.setAttribute(
      'aria-label',
      state.unseen > 0
        ? t('ui.chat.collapsed_unread', { count: state.unseen })
        : t('ui.chat.expand'),
    );
    if (touch) {
      const { button, badge: count, word } = foldButton();
      const label = line ? (collapsedTab.getAttribute('aria-label') ?? '') : t('ui.chat.collapse');
      button.setAttribute('aria-expanded', String(!line));
      button.setAttribute('aria-label', label);
      button.title = label;
      count.textContent = badge;
      count.hidden = badge === '';
      button.replaceChildren(
        ...(line ? [] : [word]),
        chatIcon(line ? (isPhoneMode() ? 'bubble' : 'expand') : 'collapse'),
        count,
      );
    }
    refreshCollapseTitles();
    if (state.expanded && !wasExpanded) {
      // The list lost its layout (and scroll position) while hidden: show its end.
      lock.jump();
      jump.hidden = true;
      syncFull();
      scrollToBottom();
      if (focusOnTab) collapseButton.focus();
    } else if (!state.expanded && wasExpanded && focusInContent && !line) {
      collapsedTab.focus();
    }
  };
  const unsubscribeCollapse = collapse.subscribe(renderCollapse);
  // The key can be rebound at any time: titles are re-read when they are about to show.
  for (const button of [collapseButton, collapsedTab]) {
    button.addEventListener('pointerenter', refreshCollapseTitles);
    button.addEventListener('focus', refreshCollapseTitles);
  }
  collapseButton.addEventListener('click', (event) => {
    // A mouse click must not leave the focus on a button (Enter would click it again).
    if (event.detail > 0) collapseButton.blur();
    collapse.collapse();
  });
  collapsedTab.addEventListener('click', (event) => {
    if (event.detail > 0) collapsedTab.blur();
    collapse.expand();
  });
  // A peek ends when the player clicks or tabs out of the panel (back to the world). M4.13: the empty
  // part of the list is the world as well. This listener captures, so it runs before the world input
  // (`pointer.ts`, bubbling); the list it hides still counts as empty there (0 <= 0 px).
  /** The newest press is on something of the panel beside the input and has not made its click yet. */
  let pressing = false;
  const onWindowPointerDown = (event: Event) => {
    pressing = event.target !== input && element.contains(event.target as Node | null);
    if (!collapse.peeking) return;
    if (!pressLeavesPanel(element, event.target)) return;
    if (document.activeElement === input) input.blur();
    collapse.endPeek();
  };
  window.addEventListener('pointerdown', onWindowPointerDown, true);
  element.addEventListener('click', () => {
    pressing = false;
  });
  element.addEventListener('focusout', (event) => {
    const next = event.relatedTarget;
    // null = the focus went to the page (a click elsewhere is handled on pointerdown, a mouse
    // click on a panel button blurs it on purpose): only a real move out of the panel ends it.
    if (next instanceof Node && !element.contains(next)) collapse.endPeek();
  });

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
    if (muted && document.activeElement === input) {
      input.blur();
      collapse.endPeek();
    }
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
    // Only a finger finds the input of a hidden panel.
    collapse.peek();
    element.dataset.open = 'true';
    setMissed(0);
    input.placeholder = placeholder();
  });
  input.addEventListener('blur', () => {
    delete element.dataset.open;
    controller.history.reset();
    input.placeholder = placeholder();
    // M6.7: the software keyboard was put away: back to the line, or the panel would lie over the area of the stick. A press on
    // a tab takes the focus as well, before its click.
    if (isTouchMode() && !pressing) collapse.endPeek();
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
          collapse.endPeek();
        }
        return;
      }
      case 'Escape':
        // The M4.4 Esc listener leaves Esc in a text entry to the field (nothing else is open).
        event.preventDefault();
        input.blur();
        collapse.endPeek();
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
  renderCollapse();
  const giveUpTouch = whenTouch(renderCollapse);

  return {
    element,
    get isOpen() {
      return document.activeElement === input;
    },
    open(prefill = '', replace = false) {
      if (input.disabled || silent) return;
      if (prefill !== '' && (replace || input.value === '')) input.value = prefill;
      // A hidden panel shows while typing (a hidden input cannot take the focus).
      collapse.peek();
      input.focus();
      setValue(input.value);
    },
    setCovered(on) {
      covered = on;
      element.classList.toggle('chat--covered', on);
      setMissed(0);
    },
    destroy() {
      if (muteTimer) clearTimeout(muteTimer);
      window.removeEventListener('pointerdown', onWindowPointerDown, true);
      listResize?.disconnect();
      giveUpTouch();
      unsubscribeCollapse();
      unsubscribeModel();
      unsubscribeSticky();
      unsubscribeSettings();
      unsubscribeStatus();
    },
  };
}
