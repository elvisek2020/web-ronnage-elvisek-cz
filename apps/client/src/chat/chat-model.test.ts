import type { ChatMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  CHAT_DEDUPE_CAP,
  ChatModel,
  InputHistory,
  ScrollLock,
  isNearBottom,
  tabsOf,
  type ChatModelChange,
  type NewChatLine,
} from './chat-model';

let nextId = 1;
const message = (overrides: Partial<ChatMessage> = {}): ChatMessage => ({
  id: nextId++,
  channel: 'say',
  fromEntityId: 7,
  fromName: 'Borek',
  text: 'Ahoj',
  ts: 1_000,
  ...overrides,
});
const chat = (overrides: Partial<ChatMessage> = {}, own = false): NewChatLine => ({
  kind: 'chat',
  ts: 1_000,
  message: message(overrides),
  own,
});
const system: NewChatLine = { kind: 'system', ts: 1, i18nKey: 'system.welcome' };
const journal: NewChatLine = { kind: 'journal', ts: 1, i18nKey: 'ui.chat.journal_respawned' };
const local: NewChatLine = { kind: 'local', ts: 1, i18nKey: 'ui.chat.reply_none', tone: 'error' };

describe('tabsOf', () => {
  it('puts chat lines in Vše and their channel', () => {
    expect(tabsOf(chat({ channel: 'say' }), 'all')).toEqual(['all', 'say']);
    expect(tabsOf(chat({ channel: 'zone' }), 'all')).toEqual(['all', 'zone']);
    expect(tabsOf(chat({ channel: 'whisper' }), 'all')).toEqual(['all', 'whisper']);
  });

  it('keeps Deník lines out of Vše and system lines in Vše + Systém', () => {
    expect(tabsOf(journal, 'all')).toEqual(['journal']);
    expect(tabsOf(system, 'say')).toEqual(['all', 'system']);
  });

  it('shows local notices in the active channel tab too', () => {
    expect(tabsOf(local, 'all')).toEqual(['all', 'system']);
    expect(tabsOf(local, 'zone')).toEqual(['all', 'system', 'zone']);
    expect(tabsOf(local, 'whisper')).toEqual(['all', 'system', 'whisper']);
    expect(tabsOf(local, 'journal')).toEqual(['all', 'system']);
  });
});

describe('ChatModel', () => {
  it('adds lines to their tabs in order with increasing seq', () => {
    const model = new ChatModel();
    const a = model.add(chat({ channel: 'say' }));
    const b = model.add(chat({ channel: 'zone' }));
    const c = model.add(system);
    expect(a?.seq).toBeLessThan(b?.seq ?? 0);
    expect(model.linesOf('all')).toEqual([a, b, c]);
    expect(model.linesOf('say')).toEqual([a]);
    expect(model.linesOf('zone')).toEqual([b]);
    expect(model.linesOf('system')).toEqual([c]);
    expect(model.linesOf('journal')).toEqual([]);
  });

  it('dedupes chat messages by id until the dedupe is reset', () => {
    const model = new ChatModel();
    const first = message({ id: 500 });
    expect(model.add({ kind: 'chat', ts: 1, message: first, own: false })).not.toBeNull();
    expect(model.add({ kind: 'chat', ts: 1, message: { ...first }, own: false })).toBeNull();
    expect(model.linesOf('all')).toHaveLength(1);
    model.resetDedupe();
    expect(model.add({ kind: 'chat', ts: 1, message: { ...first }, own: false })).not.toBeNull();
  });

  it('forgets the oldest ids beyond the dedupe cap', () => {
    const model = new ChatModel(10_000);
    for (let id = 1; id <= CHAT_DEDUPE_CAP + 1; id++) {
      model.add({ kind: 'chat', ts: 1, message: message({ id }), own: false });
    }
    expect(model.add({ kind: 'chat', ts: 1, message: message({ id: 1 }), own: false })).not.toBe(
      null,
    );
    expect(
      model.add({ kind: 'chat', ts: 1, message: message({ id: CHAT_DEDUPE_CAP + 1 }), own: false }),
    ).toBeNull();
  });

  it('caps every tab and reports the dropped tabs', () => {
    const model = new ChatModel(3, 2);
    const changes: ChatModelChange[] = [];
    model.subscribe((change) => changes.push(change));
    for (let i = 0; i < 4; i++) model.add(chat({ channel: 'say', text: `l${i}` }));
    expect(
      model.linesOf('say').map((line) => (line.kind === 'chat' ? line.message.text : '')),
    ).toEqual(['l1', 'l2', 'l3']);
    const last = changes.filter((change) => change.type === 'line').at(-1);
    expect(last?.type === 'line' && last.dropped).toEqual(['all', 'say']);
    for (let i = 0; i < 3; i++) model.add(journal);
    expect(model.linesOf('journal')).toHaveLength(2);
  });

  it('counts unread lines of inactive tabs, not own echoes or local notices', () => {
    const model = new ChatModel();
    model.add(chat({ channel: 'say' }));
    model.add(chat({ channel: 'whisper' }));
    model.add(chat({ channel: 'zone' }, true));
    model.add(local);
    model.add(system);
    model.add(journal);
    expect(model.unreadOf('all')).toBe(0); // active
    expect(model.unreadOf('say')).toBe(1);
    expect(model.unreadOf('whisper')).toBe(1);
    expect(model.unreadOf('zone')).toBe(0);
    expect(model.unreadOf('system')).toBe(1);
    expect(model.unreadOf('journal')).toBe(1);
  });

  it('marks a tab read when it becomes active and notifies', () => {
    const model = new ChatModel();
    const changes: string[] = [];
    model.subscribe((change) => changes.push(change.type));
    model.add(chat({ channel: 'whisper' }));
    changes.length = 0;
    model.setActive('whisper');
    expect(model.activeTab).toBe('whisper');
    expect(model.unreadOf('whisper')).toBe(0);
    expect(changes).toEqual(['active', 'unread']);
    // Vše now collects unread lines.
    model.add(chat({ channel: 'say' }));
    expect(model.unreadOf('all')).toBe(1);
    model.setActive('whisper');
    expect(changes.at(-1)).toBe('unread');
  });

  it('unsubscribes listeners', () => {
    const model = new ChatModel();
    let calls = 0;
    const off = model.subscribe(() => calls++);
    model.add(system);
    off();
    model.add(system);
    expect(calls).toBe(2); // line + unread of the first add
  });
});

describe('scroll lock', () => {
  it('detects the bottom within the threshold', () => {
    expect(isNearBottom(192, 400, 200)).toBe(true);
    expect(isNearBottom(200, 400, 200)).toBe(true);
    expect(isNearBottom(150, 400, 200)).toBe(false);
    expect(isNearBottom(0, 100, 200)).toBe(true);
  });

  it('scrolls while pinned and marks unseen lines while scrolled up', () => {
    const lock = new ScrollLock();
    expect(lock.appended()).toBe('scroll');
    lock.scrolled(false);
    expect(lock.atBottom).toBe(false);
    expect(lock.appended()).toBe('mark');
    expect(lock.hasUnseen).toBe(true);
    lock.scrolled(true);
    expect(lock.hasUnseen).toBe(false);
    lock.scrolled(false);
    lock.appended();
    lock.jump();
    expect(lock.atBottom).toBe(true);
    expect(lock.hasUnseen).toBe(false);
  });

  it('keeps a pinned list at its end when its height changes, never moves another one (M4.13)', () => {
    const lock = new ScrollLock();
    // A lower list is no longer near its end by itself: it has to scroll.
    expect(lock.resized(false)).toBe('scroll');
    expect(lock.atBottom).toBe(true);
    lock.scrolled(false);
    lock.appended();
    expect(lock.resized(false)).toBe('keep');
    expect(lock.hasUnseen).toBe(true);
    // A higher list that shows its end again: nothing is unseen any more.
    expect(lock.resized(true)).toBe('keep');
    expect(lock.atBottom).toBe(true);
    expect(lock.hasUnseen).toBe(false);
  });
});

describe('InputHistory', () => {
  it('browses sent lines and returns to the draft', () => {
    const history = new InputHistory(3);
    expect(history.previous('draft')).toBeNull();
    history.push('one');
    history.push('two');
    history.push('two');
    history.push('  ');
    expect(history.size).toBe(2);
    expect(history.previous('draft')).toBe('two');
    expect(history.previous('two')).toBe('one');
    expect(history.previous('one')).toBeNull();
    expect(history.next()).toBe('two');
    expect(history.next()).toBe('draft');
    expect(history.next()).toBeNull();
  });

  it('keeps at most cap lines', () => {
    const history = new InputHistory(2);
    for (const line of ['a', 'b', 'c']) history.push(line);
    expect(history.previous('')).toBe('c');
    expect(history.previous('')).toBe('b');
    expect(history.previous('')).toBeNull();
    history.reset();
    expect(history.next()).toBeNull();
  });
});
