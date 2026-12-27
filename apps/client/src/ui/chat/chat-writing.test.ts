/** Writing from the folded line under fingers (M6.7): what the software keyboard and the buttons beside it leave open. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { ChatController } from '../../chat/chat-controller';
import { ChatModel, InputHistory } from '../../chat/chat-model';
import { createChatSettingsStore } from '../../chat/chat-settings';
import { bindTouchMode } from '../../input/touch-mode';
import {
  closePage,
  dispatch,
  openPage,
  type Page,
  type TraceElement,
} from '../../testing/fake-browser';
import { ChatCollapseModel, chatSettingsCollapseStorage } from './chat-collapse';
import { createChatPanel, type ChatPanel } from './chat-panel';

let page: Page;
let panel: ChatPanel;
let cycled: number;
const part = (selector: string) =>
  (panel.element as unknown as TraceElement).querySelector<TraceElement>(selector)!;
const folded = () => panel.element.classList.contains('chat--line');

function open(search: string, silent = false): void {
  bindTouchMode({
    touchPoints: 0,
    finePointer: true,
    search,
    root: document.documentElement,
    window,
    gameKey: () => false,
    isTyping: () => false,
  });
  const settings = createChatSettingsStore({ storage: null });
  const nothing = () => () => undefined;
  const controller = {
    model: new ChatModel(),
    sticky: { channel: 'say' },
    status: { role: 'player', mutedUntil: null },
    history: new InputHistory(),
    mutedAt: () => false,
    onSticky: nothing,
    onStatus: nothing,
    cycleChannel: () => void cycled++,
  } as unknown as ChatController;
  panel = createChatPanel({
    t: (key) => key,
    controller,
    settings,
    openContextMenu: () => undefined,
    openSettings: () => undefined,
    collapse: new ChatCollapseModel(chatSettingsCollapseStorage(settings)),
    toggleKeyText: () => null,
    silent,
  });
  page.hud.append(panel.element as unknown as TraceElement);
}
/** As Safari does it: the press, then the focus goes unless somebody objects, then the click. */
const tap = (on: TraceElement) => {
  dispatch(on, 'pointerdown', { pointerType: 'touch', pointerId: 1, isPrimary: true });
  dispatch(on, 'pointerup', { pointerType: 'touch', pointerId: 1, isPrimary: true });
  const { defaultPrevented } = dispatch(on, 'mousedown', { cancelable: true });
  if (on === part('.chat__input')) on.focus();
  else if (!defaultPrevented) (document.activeElement as HTMLElement).blur();
  dispatch(on, 'click', { isTrusted: true, detail: 1 });
};

beforeEach(() => {
  page = openPage({ now: new Date('2026-06-01T10:00:00Z') });
  cycled = 0;
});
afterEach(() => {
  panel.destroy();
  closePage();
});

it('the keyboard is put away: the chat is its line again and the stick has its place', () => {
  open('?touch=1');
  expect(folded()).toBe(true);
  tap(part('.chat__input'));
  expect(folded()).toBe(false);
  // `ui/touch/keyboard.ts`
  part('.chat__input').blur();
  expect(folded()).toBe(true);
});

it('the channel changes in the middle of a sentence, the keyboard stays', () => {
  open('?touch=1');
  tap(part('.chat__input'));
  tap(part('.chat__channel'));
  expect(cycled).toBe(1);
  expect(panel.isOpen).toBe(true);
  part('.chat__input').blur();
  expect(folded()).toBe(true);
});

it('a tab takes the focus and still gets its click: the panel stays for reading', () => {
  open('?touch=1');
  tap(part('.chat__input'));
  tap(part('.chat__tab--zone'));
  expect(panel.isOpen).toBe(false);
  expect(folded()).toBe(false);
  expect(part('.chat__tab--zone').getAttribute('aria-selected')).toBe('true');
});

it('with a mouse a click on the channel takes the focus as before', () => {
  open('?touch=0');
  panel.open();
  tap(part('.chat__channel'));
  expect(panel.isOpen).toBe(false);
});

it('G1: a guest has a sentence instead of the line, for keys and for fingers', () => {
  for (const search of ['?touch=0', '?touch=1']) {
    open(search, true);
    const root = panel.element as unknown as TraceElement;
    const sentence = root.querySelector('.chat__silent');
    expect(sentence?.textContent).toBe('ui.guest.chat');
    expect(sentence?.getAttribute('title')).toBe('chat.rejected.guest');
    expect(root.querySelector('.chat__input')).toBeNull();
    expect(root.querySelector('.chat__channel')).toBeNull();
    panel.open('/w Lada ', true);
    expect(panel.isOpen).toBe(false);
    // Reading stays: the settings of the chat, and under fingers the button that unfolds it.
    expect(root.querySelector('.chat__gear')).not.toBeNull();
    if (search === '?touch=0') {
      panel.destroy();
      continue;
    }
    tap(part('.chat__fold'));
    expect(folded()).toBe(false);
  }
});
