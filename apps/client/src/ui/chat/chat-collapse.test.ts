import { describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '@ronnage/protocol';
import type { ChatLine } from '../../chat/chat-model';
import { defaultBindings, type KeyBindings } from '../../input/keymap';
import {
  ChatCollapseModel,
  chatSettingsCollapseStorage,
  chatToggleKeyAction,
  collapsedBadgeText,
  countsAsUnseen,
  isFormField,
  pressLeavesPanel,
  type ChatCollapseStorage,
  type ChatToggleKeyEvent,
} from './chat-collapse';
import {
  createChatSettingsStore,
  type ChatSettings,
  type ChatSettingsStore,
} from '../../chat/chat-settings';
import { bindTouchMode } from '../../input/touch-mode';

const TOUCH_PAGE: Parameters<typeof bindTouchMode>[0] = {
  touchPoints: 0,
  finePointer: true,
  search: '',
  root: { classList: { add: () => undefined } as unknown as DOMTokenList },
  window: { addEventListener: () => undefined, removeEventListener: () => undefined },
  gameKey: () => false,
  isTyping: () => false,
};

function memory(initial = false): ChatCollapseStorage & { saved: boolean[] } {
  let value = initial;
  const saved: boolean[] = [];
  return {
    saved,
    load: () => value,
    save: (collapsed) => {
      value = collapsed;
      saved.push(collapsed);
    },
  };
}

let seq = 0;
function chatLine(own = false): ChatLine {
  const message = {
    id: ++seq,
    channel: 'say',
    fromName: own ? 'Ja' : 'Kdosi',
    text: 'ahoj',
    ts: 0,
  } as unknown as ChatMessage;
  return { kind: 'chat', seq, ts: 0, message, own };
}
function textLine(kind: 'system' | 'journal' | 'local'): ChatLine {
  return { kind, seq: ++seq, ts: 0, i18nKey: 'x' };
}

describe('ChatCollapseModel', () => {
  it('starts from the stored choice and stores every change of it', () => {
    const storage = memory(true);
    const model = new ChatCollapseModel(storage);
    expect(model.snapshot()).toEqual({
      collapsed: true,
      peeking: false,
      expanded: false,
      unseen: 0,
    });
    model.expand();
    expect(model.collapsed).toBe(false);
    model.collapse();
    expect(storage.saved).toEqual([false, true]);
    expect(new ChatCollapseModel(memory()).collapsed).toBe(false);
    expect(new ChatCollapseModel(null).expanded).toBe(true);
  });

  it('toggle hides a visible panel and shows a hidden one', () => {
    const model = new ChatCollapseModel(memory());
    model.toggle();
    expect(model.expanded).toBe(false);
    model.toggle();
    expect(model.expanded).toBe(true);
  });

  it('counts unseen lines only while hidden; showing the panel clears the badge', () => {
    const model = new ChatCollapseModel(memory());
    model.lineAdded(chatLine());
    expect(model.unseen).toBe(0);
    model.collapse();
    model.lineAdded(chatLine());
    model.lineAdded(chatLine(true));
    model.lineAdded(textLine('system'));
    model.lineAdded(textLine('journal'));
    model.lineAdded(textLine('local'));
    expect(model.unseen).toBe(2);
    model.expand();
    expect(model.unseen).toBe(0);
  });

  it('peeks while typing without changing the stored choice', () => {
    const storage = memory(true);
    const model = new ChatCollapseModel(storage);
    model.lineAdded(chatLine());
    expect(model.peek()).toBe(true);
    expect(model.snapshot()).toEqual({ collapsed: true, peeking: true, expanded: true, unseen: 0 });
    // Lines read while the panel shows do not count.
    model.lineAdded(chatLine());
    expect(model.unseen).toBe(0);
    expect(model.peek()).toBe(false);
    model.endPeek();
    expect(model.snapshot()).toEqual({
      collapsed: true,
      peeking: false,
      expanded: false,
      unseen: 0,
    });
    expect(storage.saved).toEqual([]);
  });

  it('does not peek an expanded panel; collapse during a peek ends it', () => {
    const model = new ChatCollapseModel(memory());
    expect(model.peek()).toBe(false);
    expect(model.peeking).toBe(false);
    model.collapse();
    model.peek();
    model.toggle();
    expect(model.snapshot()).toMatchObject({ collapsed: true, peeking: false, expanded: false });
    model.peek();
    model.expand();
    expect(model.snapshot()).toMatchObject({ collapsed: false, peeking: false, expanded: true });
  });

  it('notifies on changes only', () => {
    const model = new ChatCollapseModel(memory());
    const listener = vi.fn();
    const off = model.subscribe(listener);
    model.expand();
    model.endPeek();
    expect(listener).not.toHaveBeenCalled();
    model.collapse();
    expect(listener).toHaveBeenLastCalledWith({
      collapsed: true,
      peeking: false,
      expanded: false,
      unseen: 0,
    });
    model.lineAdded(chatLine());
    expect(listener).toHaveBeenCalledTimes(2);
    off();
    model.expand();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('survives a storage that throws (choice kept in memory)', () => {
    const model = new ChatCollapseModel({
      load: () => {
        throw new Error('blocked');
      },
      save: () => {
        throw new Error('blocked');
      },
    });
    expect(model.collapsed).toBe(false);
    model.collapse();
    expect(model.collapsed).toBe(true);
  });
});

describe('badge and unseen lines', () => {
  it('caps the badge text', () => {
    expect(collapsedBadgeText(0)).toBe('');
    expect(collapsedBadgeText(7)).toBe('7');
    expect(collapsedBadgeText(99)).toBe('99');
    expect(collapsedBadgeText(100)).toBe('99+');
  });

  it('counts incoming messages and system lines, not own echoes, notices or the Deník', () => {
    expect(countsAsUnseen(chatLine())).toBe(true);
    expect(countsAsUnseen(chatLine(true))).toBe(false);
    expect(countsAsUnseen(textLine('system'))).toBe(true);
    expect(countsAsUnseen(textLine('local'))).toBe(false);
    expect(countsAsUnseen(textLine('journal'))).toBe(false);
  });
});

describe('chatToggleKeyAction', () => {
  const key = (code: string, extra: Partial<ChatToggleKeyEvent> = {}): ChatToggleKeyEvent => ({
    code,
    repeat: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    target: { tagName: 'BODY' },
    ...extra,
  });
  const world = { canToggle: true, bindings: defaultBindings() as KeyBindings };

  it('fires for the default H in the world', () => {
    expect(chatToggleKeyAction(key('KeyH'), world)).toBe(true);
    expect(chatToggleKeyAction(key('KeyJ'), world)).toBe(false);
  });

  it('follows a rebinding (both slots)', () => {
    const bindings = { ...defaultBindings(), chat_toggle: ['KeyO', 'F2'] } as KeyBindings;
    expect(chatToggleKeyAction(key('KeyH'), { canToggle: true, bindings })).toBe(false);
    expect(chatToggleKeyAction(key('KeyO'), { canToggle: true, bindings })).toBe(true);
    expect(chatToggleKeyAction(key('F2'), { canToggle: true, bindings })).toBe(true);
    const unbound = { ...defaultBindings(), chat_toggle: [null, null] } as KeyBindings;
    expect(chatToggleKeyAction(key('KeyH'), { canToggle: true, bindings: unbound })).toBe(false);
  });

  it('never fires outside the world, with modifiers, on repeat, composing or in a field', () => {
    expect(chatToggleKeyAction(key('KeyH'), { ...world, canToggle: false })).toBe(false);
    expect(chatToggleKeyAction(key('KeyH', { ctrlKey: true }), world)).toBe(false);
    expect(chatToggleKeyAction(key('KeyH', { altKey: true }), world)).toBe(false);
    expect(chatToggleKeyAction(key('KeyH', { metaKey: true }), world)).toBe(false);
    expect(chatToggleKeyAction(key('KeyH', { repeat: true }), world)).toBe(false);
    expect(chatToggleKeyAction(key('KeyH', { isComposing: true }), world)).toBe(false);
    expect(chatToggleKeyAction(key('KeyH', { target: { tagName: 'INPUT' } }), world)).toBe(false);
    // A focused HUD button does not block it (like the other game keys).
    expect(chatToggleKeyAction(key('KeyH', { target: { tagName: 'BUTTON' } }), world)).toBe(true);
  });

  it('ignores a reserved code even if it got into the bindings', () => {
    const bindings = { ...defaultBindings(), chat_toggle: ['Enter', null] } as KeyBindings;
    expect(chatToggleKeyAction(key('Enter'), { canToggle: true, bindings })).toBe(false);
  });

  it('recognizes form fields', () => {
    expect(isFormField({ tagName: 'textarea' })).toBe(true);
    expect(isFormField({ tagName: 'SELECT' })).toBe(true);
    expect(isFormField({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isFormField({ tagName: 'BUTTON' })).toBe(false);
    expect(isFormField(null)).toBe(false);
  });
});

describe('chatSettingsCollapseStorage', () => {
  it('reads and writes the `collapsed` field of the chat settings', () => {
    let current = { collapsed: false } as unknown as ChatSettings;
    const store = {
      get: () => current,
      update: (patch: object) => {
        current = { ...current, ...patch };
      },
    } as unknown as ChatSettingsStore;
    const storage = chatSettingsCollapseStorage(store);
    expect(storage.load()).toBe(false);
    storage.save(true);
    expect(storage.load()).toBe(true);
  });

  it('under fingers starts folded and keeps a choice of its own (M6.7)', () => {
    bindTouchMode({ ...TOUCH_PAGE, search: '?touch=1' });
    const settings = createChatSettingsStore({ storage: null });
    const storage = chatSettingsCollapseStorage(settings);
    expect(storage.load()).toBe(true);
    storage.save(false);
    expect(storage.load()).toBe(false);
    // The computer of the same player shows what it showed.
    expect(settings.get().collapsed).toBe(false);
    storage.save(true);
    bindTouchMode(TOUCH_PAGE);
    expect(storage.load()).toBe(false);
    expect(settings.get().collapsedTouch).toBe(true);
  });

  it('treats a missing field as expanded', () => {
    const store = { get: () => ({}) } as unknown as ChatSettingsStore;
    expect(new ChatCollapseModel(chatSettingsCollapseStorage(store)).collapsed).toBe(false);
  });
});

describe('pressLeavesPanel (what ends a peek)', () => {
  const area = (scrollHeight: number) =>
    ({ hasAttribute: () => true, scrollHeight, clientHeight: 400 }) as unknown as EventTarget;
  const inside = { contains: () => true };

  it('a press outside the panel or on the empty part of its list leaves it', () => {
    expect(pressLeavesPanel({ contains: () => false }, {} as EventTarget)).toBe(true);
    expect(pressLeavesPanel(inside, area(400))).toBe(true);
  });

  it('a press on a line, a button or a list that scrolls does not', () => {
    expect(pressLeavesPanel(inside, { hasAttribute: () => false } as unknown as EventTarget)).toBe(
      false,
    );
    expect(pressLeavesPanel(inside, area(900))).toBe(false);
  });
});
