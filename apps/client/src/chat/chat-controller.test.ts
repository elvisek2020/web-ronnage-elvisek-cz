import {
  CLIENT_MESSAGE_SCHEMAS,
  type ClientMessage,
  type ClientMessageType,
  type SuperStateMessage,
} from '@ronnage/protocol';
import { describe, expect, it, vi } from 'vitest';
import {
  CHAT_HELP_KEYS,
  ChatController,
  GM_HELP_KEYS,
  bindChatKeys,
  chatKeyAction,
  isInteractiveTarget,
  type ChatKeyEvent,
  type ChatRoom,
} from './chat-controller';
import { TEST_CHAT_FILTER } from './chat-filter';
import type { ChatLine, ChatTab } from './chat-model';
import { createChatSettingsStore } from './chat-settings';

type Handler = (payload: unknown) => void;

/** Colyseus-like room: several handlers per type (the SDK's emitter). */
class FakeRoom implements ChatRoom {
  readonly handlers = new Map<string, Handler[]>();
  onMessage<T>(type: string, callback: (payload: T) => void): void {
    const list = this.handlers.get(type) ?? [];
    list.push(callback as Handler);
    this.handlers.set(type, list);
  }
  emit(type: string, payload: unknown): void {
    for (const handler of this.handlers.get(type) ?? []) handler(payload);
  }
}

const t = (key: string, params?: Record<string, string | number>) =>
  params ? `${key}${JSON.stringify(params)}` : key;

function setup(
  options: {
    connected?: boolean;
    now?: number;
    contextMuteMinutes?: number | null;
    sit?: (sit: boolean | null) => void;
    itemName?: (itemId: string) => string;
    assist?: (name: string) => { i18nKey: string; params?: Record<string, string> } | null;
    superState?: () => SuperStateMessage;
  } = {},
) {
  const sent: Array<{ type: string; payload: unknown }> = [];
  const connected = { value: options.connected ?? true };
  const send = <K extends ClientMessageType>(type: K, payload: ClientMessage<K>): boolean => {
    // Same contract as ZoneConnection.send: schema-validated, false without a room.
    if (!connected.value || !CLIENT_MESSAGE_SCHEMAS[type].safeParse(payload).success) return false;
    sent.push({ type, payload });
    return true;
  };
  const settings = createChatSettingsStore({ storage: null });
  const bubbles = { showChatBubble: vi.fn(), setChatBubbles: vi.fn() };
  const toast = vi.fn();
  const controller = new ChatController({
    t,
    send,
    settings,
    filter: TEST_CHAT_FILTER,
    contextMuteMinutes: options.contextMuteMinutes === undefined ? 15 : options.contextMuteMinutes,
    ownName: 'Ája',
    bubbles,
    toast,
    now: () => options.now ?? 5_000,
    ...(options.sit ? { sit: options.sit } : {}),
    ...(options.itemName ? { itemName: options.itemName } : {}),
    ...(options.assist ? { assist: options.assist } : {}),
    ...(options.superState ? { superState: options.superState } : {}),
  });
  const room = new FakeRoom();
  controller.setRoom(room);
  return { controller, room, sent, settings, bubbles, toast, connected };
}

const keys = (lines: readonly ChatLine[]) =>
  lines.map((line) => (line.kind === 'chat' ? `chat:${line.message.text}` : line.i18nKey));
const linesOf = (controller: ChatController, tab: ChatTab) => keys(controller.model.linesOf(tab));

const chatMessage = (overrides: Record<string, unknown> = {}) => ({
  id: 1,
  channel: 'say',
  fromEntityId: 3,
  fromName: 'Borek',
  text: 'Ahoj',
  ts: 1_000,
  ...overrides,
});

describe('ChatController: incoming messages', () => {
  it('adds chat lines, marks own echoes and dedupes by id', () => {
    const { controller, room } = setup();
    room.emit('chat_message', chatMessage());
    room.emit('chat_message', chatMessage());
    room.emit('chat_message', chatMessage({ id: 2, fromName: 'ája', text: 'Moje' }));
    const lines = controller.model.linesOf('say');
    expect(keys(lines)).toEqual(['chat:Ahoj', 'chat:Moje']);
    expect(lines.map((line) => line.kind === 'chat' && line.own)).toEqual([false, true]);
  });

  it('ignores malformed messages and messages of an older room', () => {
    const { controller, room } = setup();
    room.emit('chat_message', { id: 'x' });
    const next = new FakeRoom();
    controller.setRoom(next);
    room.emit('chat_message', chatMessage({ id: 9 }));
    expect(controller.model.linesOf('all')).toHaveLength(0);
    // The new room may reuse ids (server restart).
    next.emit('chat_message', chatMessage({ id: 1 }));
    expect(controller.model.linesOf('all')).toHaveLength(1);
  });

  it('remembers the last incoming whisper for /r, not the own echo', () => {
    const { controller, room, sent } = setup();
    room.emit('chat_message', chatMessage({ id: 1, channel: 'whisper', fromName: 'Borek' }));
    room.emit(
      'chat_message',
      chatMessage({ id: 2, channel: 'whisper', fromName: 'Ája', toName: 'Cyril' }),
    );
    expect(controller.lastWhisperFrom).toBe('Borek');
    controller.submit('/r jasně');
    expect(sent).toEqual([
      { type: 'chat', payload: { channel: 'whisper', to: 'Borek', text: 'jasně' } },
    ]);
  });

  it('shows bubbles for Okolí only, masked, and not when switched off', () => {
    const { controller, room, bubbles, settings } = setup();
    expect(bubbles.setChatBubbles).toHaveBeenCalledWith(true);
    room.emit('chat_message', chatMessage({ id: 1, text: 'ty bubaku' }));
    room.emit('chat_message', chatMessage({ id: 2, channel: 'zone' }));
    room.emit('chat_message', chatMessage({ id: 3, fromEntityId: undefined }));
    expect(bubbles.showChatBubble).toHaveBeenCalledTimes(1);
    expect(bubbles.showChatBubble).toHaveBeenCalledWith(3, controller.displayText('ty bubaku'));
    settings.update({ bubbles: false });
    expect(bubbles.setChatBubbles).toHaveBeenLastCalledWith(false);
    room.emit('chat_message', chatMessage({ id: 4 }));
    expect(bubbles.showChatBubble).toHaveBeenCalledTimes(1);
  });

  it('masks text only while the profanity setting is on', () => {
    const { controller, settings } = setup();
    // maskProfanity is W1's (pass-through until it lands): masking never changes the length.
    const masked = controller.displayText('ty bubaku');
    expect([...masked]).toHaveLength([...'ty bubaku'].length);
    settings.update({ profanityFilter: false });
    expect(controller.displayText('ty bubaku')).toBe('ty bubaku');
  });

  it('hides lines of blocked names (race right after a block)', () => {
    const { controller, room } = setup();
    room.emit('block_list', { entries: [{ name: 'Borek' }], max: 100 });
    room.emit('chat_message', chatMessage({ id: 1, fromName: 'BOREK' }));
    expect(controller.model.linesOf('all')).toHaveLength(0);
    expect(controller.isBlocked('borek')).toBe(true);
  });

  it('turns rejections into local error notices (rate limit seconds from retryInS)', () => {
    const { controller, room } = setup();
    room.emit('chat_rejected', { reason: 'rate_limited', retryInS: 3 });
    room.emit('chat_rejected', { reason: 'not_found', params: { name: 'Xaver' } });
    const lines = controller.model.linesOf('system');
    expect(
      lines.map((line) => line.kind === 'local' && [line.i18nKey, line.params, line.tone]),
    ).toEqual([
      ['chat.rejected.rate_limited', { seconds: 3 }, 'error'],
      ['chat.rejected.not_found', { name: 'Xaver' }, 'error'],
    ]);
  });

  it('keeps the chat status (role, mute) and notifies', () => {
    const { controller, room } = setup({ now: 5_000 });
    const listener = vi.fn();
    controller.onStatus(listener);
    expect(controller.staff).toBe(false);
    room.emit('chat_status', { role: 'gm', mutedUntil: 9_000 });
    expect(listener).toHaveBeenCalledWith({ role: 'gm', mutedUntil: 9_000 });
    expect(controller.staff).toBe(true);
    expect(controller.mutedAt(5_000)).toBe(true);
    expect(controller.mutedAt(9_000)).toBe(false);
    room.emit('chat_status', { role: 'player', mutedUntil: 0 });
    expect(controller.mutedAt(1e15)).toBe(true);
    room.emit('chat_status', { role: 'player', mutedUntil: null });
    expect(controller.mutedAt()).toBe(false);
  });

  it('adds system messages to Vše and Systém', () => {
    const { controller, room } = setup();
    room.emit('system_msg', {
      i18nKey: 'system.announce',
      params: { text: 'Restart', from: 'Gm' },
    });
    expect(linesOf(controller, 'all')).toEqual(['system.announce']);
    expect(linesOf(controller, 'system')).toEqual(['system.announce']);
  });

  it('shows GM and social results; social results also as a toast', () => {
    const { controller, room, toast } = setup();
    room.emit('gm_result', { cmd: 'announce', ok: true });
    room.emit('social_result', { action: 'block', ok: true, params: { name: 'Borek' } });
    room.emit('social_result', { action: 'report', ok: false, reason: 'limit' });
    expect(linesOf(controller, 'system')).toEqual([
      'ui.gm.result.announced',
      'ui.moderation.result.blocked',
      'ui.moderation.result.limit',
    ]);
    expect(toast.mock.calls).toEqual([
      ['ui.moderation.result.blocked', { name: 'Borek' }],
      ['ui.moderation.result.limit', undefined],
    ]);
  });

  it('keeps the block list and notifies', () => {
    const { controller, room } = setup();
    const listener = vi.fn();
    controller.onBlockList(listener);
    room.emit('block_list', { entries: [{ name: 'Borek' }], max: 100 });
    expect(controller.blockList).toEqual({ entries: [{ name: 'Borek' }], max: 100 });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('writes the Deník from xp_gain, level_up, died and the respawn', () => {
    const { controller, room } = setup();
    room.emit('xp_gain', { xp: 10, sp: 0, source: 4 });
    room.emit('level_up', { level: 2 });
    room.emit('died', { killerId: 9, killerNameKey: 'mob.grey_wolf.name' });
    controller.ownDeadChanged(true);
    controller.ownDeadChanged(false);
    expect(linesOf(controller, 'journal')).toEqual([
      'ui.chat.journal_xp',
      'ui.chat.journal_level_up',
      'ui.chat.journal_died',
      'ui.chat.journal_respawned',
    ]);
    expect(controller.model.linesOf('all')).toHaveLength(0);
  });

  it('writes one death once, however often the server tells it, and the next one again', () => {
    const wolf = { killerId: 9, killerNameKey: 'mob.grey_wolf.name' };
    const died = 'ui.chat.journal_died';
    const respawned = 'ui.chat.journal_respawned';
    const { controller, room } = setup();
    controller.ownDeadChanged(false);
    room.emit('died', wolf);
    // Lost right after the message: `self` still finds the old state, which knows of no death.
    controller.ownDeadChanged(false);
    room.emit('died', wolf);
    controller.ownDeadChanged(true);
    // The connection was lost for a moment: the server says it again (`ZoneRoom.resendDied`).
    room.emit('died', wolf);
    controller.ownDeadChanged(true);
    // The same in another room, before and after its state.
    const next = new FakeRoom();
    controller.setRoom(next);
    next.emit('died', wolf);
    controller.ownDeadChanged(true);
    next.emit('died', wolf);
    expect(linesOf(controller, 'journal')).toEqual([died]);
    controller.ownDeadChanged(false);
    next.emit('died', wolf);
    controller.ownDeadChanged(true);
    expect(linesOf(controller, 'journal')).toEqual([died, respawned, died]);
    // Whoever left dead comes back alive in a new room: no respawn to see, but the next death is another one.
    const later = new FakeRoom();
    controller.setRoom(later);
    controller.ownDeadChanged(false);
    later.emit('died', wolf);
    expect(linesOf(controller, 'journal')).toEqual([died, respawned, died, died]);
  });

  it('a page loaded anew by a dead character tells that death once, then the next one', () => {
    const { controller, room } = setup();
    controller.ownDeadChanged(true);
    room.emit('died', { killerId: null });
    controller.ownDeadChanged(false);
    room.emit('died', { killerId: null });
    room.emit('died', { killerId: null });
    expect(linesOf(controller, 'journal')).toEqual([
      'ui.chat.journal_died_unknown',
      'ui.chat.journal_respawned',
      'ui.chat.journal_died_unknown',
    ]);
  });
});

describe('ChatController: input', () => {
  it('sends plain text to the sticky channel and remembers it in the history', () => {
    const { controller, sent } = setup();
    expect(controller.submit('Ahoj')).toEqual({ clear: true });
    expect(sent).toEqual([{ type: 'chat', payload: { channel: 'say', text: 'Ahoj' } }]);
    expect(controller.history.previous('')).toBe('Ahoj');
  });

  it('switches and persists the sticky channel (whispers are not persisted)', () => {
    const { controller, sent, settings } = setup();
    const listener = vi.fn();
    controller.onSticky(listener);
    controller.submit('/z');
    expect(controller.sticky).toEqual({ channel: 'zone' });
    expect(settings.get().channel).toBe('zone');
    controller.submit('Kdo jde?');
    controller.submit('/w Borek');
    expect(controller.sticky).toEqual({ channel: 'whisper', to: 'Borek' });
    expect(settings.get().channel).toBe('zone');
    controller.submit('psst');
    expect(sent.map((entry) => entry.payload)).toEqual([
      { channel: 'zone', text: 'Kdo jde?' },
      { channel: 'whisper', to: 'Borek', text: 'psst' },
    ]);
    expect(controller.cycleChannel()).toEqual({ channel: 'say' });
    expect(controller.cycleChannel()).toEqual({ channel: 'zone' });
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it('restores the stored sticky channel', () => {
    const settings = createChatSettingsStore({ storage: null });
    settings.update({ channel: 'zone' });
    const controller = new ChatController({
      t,
      send: () => true,
      settings,
      filter: null,
      ownName: 'Ája',
    });
    expect(controller.sticky).toEqual({ channel: 'zone' });
  });

  it('sends block, unblock and GM commands; /report asks the UI for the dialog', () => {
    const { controller, sent } = setup();
    const report = vi.fn();
    controller.onReportRequest(report);
    controller.submit('/block Borek');
    controller.submit('/unblock Borek');
    controller.submit('/report Borek');
    controller.submit('/gm mute Borek 10 spam');
    expect(report).toHaveBeenCalledWith('Borek');
    expect(sent).toEqual([
      { type: 'block', payload: { name: 'Borek' } },
      { type: 'unblock', payload: { name: 'Borek' } },
      {
        type: 'gm_command',
        payload: { cmd: 'mute', target: 'Borek', minutes: 10, reason: 'spam' },
      },
    ]);
  });

  it('sends reports with a trimmed note or none', () => {
    const { controller, sent } = setup();
    controller.report('Borek', 'spam', '  reklama na zlato ');
    controller.report('Borek', 'name', '   ');
    expect(sent).toEqual([
      {
        type: 'report_player',
        payload: { name: 'Borek', category: 'spam', note: 'reklama na zlato' },
      },
      { type: 'report_player', payload: { name: 'Borek', category: 'name' } },
    ]);
  });

  it('context-menu GM actions (mute for the content minutes)', () => {
    const { controller, sent } = setup();
    controller.gmQuick('mute', 'Borek');
    controller.gmQuick('kick', 'Borek');
    controller.gmQuick('teleport_to', 'Borek');
    controller.gmQuick('summon', 'Borek');
    expect(sent.map((entry) => entry.payload)).toEqual([
      { cmd: 'mute', target: 'Borek', minutes: 15 },
      { cmd: 'kick', target: 'Borek' },
      { cmd: 'teleport_to', target: 'Borek' },
      { cmd: 'summon', target: 'Borek' },
    ]);
  });

  it('has no context-menu mute without the content minutes', () => {
    const { controller, sent } = setup({ contextMuteMinutes: null });
    expect(controller.contextMuteMinutes).toBeNull();
    expect(controller.gmQuick('mute', 'Borek')).toBe(false);
    expect(sent).toEqual([]);
  });

  it('shows the help; staff also get the GM help', () => {
    const { controller, room } = setup();
    controller.submit('/help');
    expect(linesOf(controller, 'system')).toEqual([...CHAT_HELP_KEYS]);
    room.emit('chat_status', { role: 'admin', mutedUntil: null });
    controller.submit('/pomoc');
    expect(linesOf(controller, 'system').slice(CHAT_HELP_KEYS.length)).toEqual([
      ...CHAT_HELP_KEYS,
      ...GM_HELP_KEYS,
    ]);
    controller.submit('/gm help');
    expect(linesOf(controller, 'system').slice(-GM_HELP_KEYS.length)).toEqual([...GM_HELP_KEYS]);
  });

  it('M4.8: /sednout and /vstat go to the app, never to the server as chat', () => {
    const sit = vi.fn();
    const { controller, sent } = setup({ sit });
    expect(controller.submit('/sednout')).toEqual({ clear: true });
    expect(controller.submit('/vstat')).toEqual({ clear: true });
    expect(sit.mock.calls).toEqual([[null], [false]]);
    expect(sent).toEqual([]);
    expect(CHAT_HELP_KEYS).toContain('ui.rest.chat_help');
  });

  it('M7: /assist goes to the app and shows its notice; never sent as chat', () => {
    const assist = vi.fn((name: string) =>
      name === 'Bořek' ? null : { i18nKey: 'ui.skills.assist_not_found', params: { name } },
    );
    const { controller, sent } = setup({ assist });
    expect(controller.submit('/assist Bořek')).toEqual({ clear: true });
    expect(controller.submit('/assist Dana')).toEqual({ clear: true });
    expect(assist.mock.calls).toEqual([['Bořek'], ['Dana']]);
    expect(linesOf(controller, 'system')).toEqual(['ui.skills.assist_not_found']);
    expect(controller.submit('/assist')).toEqual({ clear: false });
    expect(sent).toEqual([]);
    expect(CHAT_HELP_KEYS).toContain('ui.skills.assist_help');
  });

  it('M7: without the app hook /assist is an unknown command', () => {
    const { controller } = setup();
    expect(controller.submit('/assist Bořek')).toEqual({ clear: false });
    expect(linesOf(controller, 'system')).toEqual(['ui.chat.unknown_command']);
  });

  it('M4.8: without the app hook /sednout is an unknown command', () => {
    const { controller, sent } = setup();
    expect(controller.submit('/sednout')).toEqual({ clear: false });
    expect(linesOf(controller, 'system')).toEqual(['ui.chat.unknown_command']);
    expect(sent).toEqual([]);
  });

  it('shows usage notices locally and keeps the typed text', () => {
    const { controller, sent } = setup();
    expect(controller.submit('/w')).toEqual({ clear: false });
    expect(controller.submit('/gm mute Borek')).toEqual({ clear: false });
    expect(controller.submit('/tanec')).toEqual({ clear: false });
    expect(controller.submit('/r ahoj')).toEqual({ clear: true });
    expect(sent).toEqual([]);
    const notices = controller.model
      .linesOf('system')
      .map((line) => (line.kind === 'local' ? [line.i18nKey, line.params] : null));
    expect(notices).toEqual([
      ['ui.chat.whisper_usage', undefined],
      ['ui.gm.usage', { usage: 'ui.gm.help_mute' }],
      ['ui.chat.unknown_command', { command: '/tanec' }],
      ['ui.chat.reply_none', undefined],
    ]);
    expect(controller.history.size).toBe(1);
  });

  it('says the server is unavailable when nothing could be sent and keeps the text', () => {
    const { controller, connected } = setup();
    connected.value = false;
    expect(controller.submit('Ahoj')).toEqual({ clear: false });
    expect(linesOf(controller, 'system')).toEqual(['error.server_unavailable']);
  });

  it('shows local notices in the active channel tab too', () => {
    const { controller } = setup();
    controller.model.setActive('say');
    controller.submit('/w');
    expect(linesOf(controller, 'say')).toEqual(['ui.chat.whisper_usage']);
  });

  it('knows its own name case-insensitively and drafts whispers', () => {
    const { controller } = setup();
    expect(controller.isOwnName('ÁJA')).toBe(true);
    expect(controller.isOwnName('Borek')).toBe(false);
    expect(controller.whisperDraft('Borek')).toBe('/w Borek ');
  });

  it('stops after destroy', () => {
    const { controller, room } = setup();
    controller.destroy();
    room.emit('chat_message', chatMessage());
    expect(controller.model.linesOf('all')).toHaveLength(0);
  });
});

describe('chat keys', () => {
  const body = { tagName: 'BODY', getAttribute: () => null };
  const key = (overrides: Partial<ChatKeyEvent> = {}): ChatKeyEvent => ({
    key: 'Enter',
    code: 'Enter',
    repeat: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    target: body,
    ...overrides,
  });

  it('Enter and NumpadEnter open the input in the world', () => {
    expect(chatKeyAction(key(), { canOpen: true })).toBe('open');
    expect(chatKeyAction(key({ code: 'NumpadEnter' }), { canOpen: true })).toBe('open');
    // R2.1: Shift is held in a fight, it shows the second page of the bar.
    expect(chatKeyAction(key({ shiftKey: true }), { canOpen: true })).toBe('open');
  });

  it('/ opens the input with a slash (also with Shift or AltGr)', () => {
    expect(chatKeyAction(key({ key: '/', code: 'Slash' }), { canOpen: true })).toBe('slash');
    expect(
      chatKeyAction(key({ key: '/', code: 'Digit7', shiftKey: true }), { canOpen: true }),
    ).toBe('slash');
    expect(
      chatKeyAction(key({ key: '/', code: 'KeyQ', ctrlKey: true, altKey: true }), {
        canOpen: true,
      }),
    ).toBe('slash');
    expect(chatKeyAction(key({ key: '/', ctrlKey: true }), { canOpen: true })).toBeNull();
    expect(chatKeyAction(key({ key: '/', metaKey: true }), { canOpen: true })).toBeNull();
  });

  it('does nothing outside the world, on repeat, while composing or with Ctrl, Alt and Cmd', () => {
    expect(chatKeyAction(key(), { canOpen: false })).toBeNull();
    expect(chatKeyAction(key({ repeat: true }), { canOpen: true })).toBeNull();
    expect(chatKeyAction(key({ isComposing: true }), { canOpen: true })).toBeNull();
    for (const modifier of ['ctrlKey', 'altKey', 'metaKey'] as const) {
      expect(chatKeyAction(key({ [modifier]: true }), { canOpen: true })).toBeNull();
    }
    expect(chatKeyAction(key({ key: 'a', code: 'KeyA' }), { canOpen: true })).toBeNull();
  });

  it('leaves Enter to focused widgets (text fields, buttons, tabs)', () => {
    const input = { tagName: 'INPUT', type: 'text' };
    const button = { tagName: 'BUTTON' };
    const tab = {
      tagName: 'DIV',
      getAttribute: (name: string) => (name === 'role' ? 'tab' : null),
    };
    for (const target of [input, button, tab, { isContentEditable: true }]) {
      expect(isInteractiveTarget(target)).toBe(true);
      expect(chatKeyAction(key({ target }), { canOpen: true })).toBeNull();
    }
    expect(isInteractiveTarget(body)).toBe(false);
    expect(isInteractiveTarget({ tagName: 'CANVAS' })).toBe(false);
    expect(isInteractiveTarget(null)).toBe(false);
  });

  it('keeps a key bound to a game action', () => {
    const isBound = (code: string) => code === 'Slash';
    expect(chatKeyAction(key({ key: '/', code: 'Slash' }), { canOpen: true, isBound })).toBeNull();
    expect(chatKeyAction(key(), { canOpen: true, isBound })).toBe('open');
  });

  it('binds a keydown listener that opens and consumes the key', () => {
    let listener: ((event: Event) => void) | null = null;
    const target = {
      addEventListener: (_type: string, callback: EventListenerOrEventListenerObject) => {
        listener = callback as (event: Event) => void;
      },
      removeEventListener: vi.fn(),
    };
    const open = vi.fn();
    const unbind = bindChatKeys(target, { state: () => ({ canOpen: true }), open });
    const preventDefault = vi.fn();
    const fire = (overrides: Partial<ChatKeyEvent>) =>
      (listener as unknown as (event: unknown) => void)({ ...key(overrides), preventDefault });
    fire({});
    fire({ key: '/', code: 'Slash' });
    fire({ key: 'x', code: 'KeyX' });
    expect(open.mock.calls).toEqual([[''], ['/']]);
    expect(preventDefault).toHaveBeenCalledTimes(2);
    unbind();
    expect(target.removeEventListener).toHaveBeenCalledTimes(1);
  });
});

describe('ChatController M5 (GM give, Deník lines)', () => {
  it('translates the item id of a /gm give result through the catalog', () => {
    const { controller, room } = setup({ itemName: (id) => `name:${id}` });
    room.emit('gm_result', {
      cmd: 'give',
      ok: true,
      params: { name: 'Borek', qty: 2, item: 'item.wolf_pelt' },
    });
    const lines = controller.model.linesOf('system');
    expect(lines.map((line) => (line.kind === 'chat' ? '' : line.params))).toEqual([
      { name: 'Borek', qty: 2, item: 'name:item.wolf_pelt' },
    ]);
    room.emit('gm_result', { cmd: 'give', ok: false, reason: 'give_failed' });
    expect(linesOf(controller, 'system')).toEqual([
      'ui.gm.result.given',
      'ui.gm.result.give_failed',
    ]);
  });

  it('adds Deník lines from outside (loot) and lists /gm give in the GM help', () => {
    const { controller } = setup();
    controller.addJournal({ i18nKey: 'ui.loot.journal_item', params: { item: 'Kyj' } });
    controller.addJournal(null);
    expect(linesOf(controller, 'journal')).toEqual(['ui.loot.journal_item']);
    expect(GM_HELP_KEYS).toContain('ui.gm.help_give');
  });
});

describe('ChatController M5.1 (event announcements, GM event results)', () => {
  /** A controller whose translator marks what it translated. */
  function eventSetup() {
    const controller = new ChatController({
      t: (key, params) => (params ? `T(${key})${JSON.stringify(params)}` : `T(${key})`),
      send: () => true,
      settings: createChatSettingsStore({ storage: null }),
      filter: null,
      ownName: 'Ája',
      now: () => 1,
    });
    const room = new FakeRoom();
    controller.setRoom(room);
    const paramsOf = (tab: ChatTab) =>
      controller.model.linesOf(tab).map((line) => (line.kind === 'chat' ? null : line.params));
    return { controller, room, paramsOf };
  }

  it('translates the event name of notice.event.* and copies outcomes to the Deník', () => {
    const { controller, room, paramsOf } = eventSetup();
    room.emit('system_msg', {
      i18nKey: 'notice.event.announced',
      params: { name: 'event.ashen_raid.name', seconds: 60 },
    });
    room.emit('system_msg', {
      i18nKey: 'notice.event.success',
      params: { name: 'event.ashen_raid.name' },
    });
    room.emit('system_msg', { i18nKey: 'notice.event.xp_boost_on', params: { factor: 2 } });
    room.emit('system_msg', { i18nKey: 'system.announce', params: { name: 'event.x.name' } });
    expect(paramsOf('system')).toEqual([
      { name: 'T(event.ashen_raid.name)', seconds: 60 },
      { name: 'T(event.ashen_raid.name)' },
      { factor: 2 },
      { name: 'event.x.name' },
    ]);
    expect(linesOf(controller, 'journal')).toEqual([
      'notice.event.success',
      'notice.event.xp_boost_on',
    ]);
    expect(paramsOf('journal')).toEqual([{ name: 'T(event.ashen_raid.name)' }, { factor: 2 }]);
  });

  it('translates the event param of GM event results; xp off keeps its own key', () => {
    const { controller, room, paramsOf } = eventSetup();
    room.emit('gm_result', {
      cmd: 'event_start',
      ok: true,
      params: { event: 'event.gate_drill.name' },
    });
    room.emit('gm_result', { cmd: 'event_xp', ok: true, i18nKey: 'ui.gm.result.event_xp_off' });
    room.emit('gm_result', {
      cmd: 'event_xp',
      ok: true,
      i18nKey: 'ui.gm.result.event_xp_set',
      params: { factor: 2 },
    });
    room.emit('gm_result', {
      cmd: 'event_start',
      ok: false,
      reason: 'unknown_event',
      params: { name: 'event.nope' },
    });
    expect(linesOf(controller, 'system')).toEqual([
      'ui.gm.result.event_started',
      'ui.gm.result.event_xp_off',
      'ui.gm.result.event_xp_set',
      'ui.gm.result.unknown_event',
    ]);
    expect(paramsOf('system')).toEqual([
      { event: 'T(event.gate_drill.name)' },
      undefined,
      { factor: 2 },
      { name: 'event.nope' },
    ]);
    expect(GM_HELP_KEYS).toEqual(
      expect.arrayContaining([
        'ui.gm.help_event_start',
        'ui.gm.help_event_stop',
        'ui.gm.help_event_xp',
        'ui.gm.help_super',
      ]),
    );
  });
});

describe('ChatController M4.12 (quiet admin panel results)', () => {
  it('does not echo the read-only panel commands into Systém; sanctions stay visible', () => {
    const { controller, room } = setup();
    room.emit('gm_result', { cmd: 'who', ok: true, params: { count: 3 } });
    room.emit('gm_result', { cmd: 'player_lookup', ok: false, reason: 'not_found' });
    room.emit('gm_result', { cmd: 'bug_reports_list', ok: true, params: { count: 2 } });
    room.emit('gm_result', { cmd: 'bug_report_show', ok: true, params: { ref: '1a2b3c4d' } });
    room.emit('gm_result', {
      cmd: 'bug_report_mark',
      ok: true,
      params: { ref: '1a2b3c4d', status: 'seen' },
    });
    room.emit('gm_result', { cmd: 'ban', ok: true, params: { name: 'Borek', days: 3 } });
    room.emit('gm_result', {
      cmd: 'ban',
      ok: true,
      i18nKey: 'ui.gm.result.banned_permanent',
      params: { name: 'Borek' },
    });
    room.emit('gm_result', {
      cmd: 'unban',
      ok: false,
      reason: 'not_banned',
      params: { name: 'Borek' },
    });
    expect(linesOf(controller, 'system')).toEqual([
      'ui.gm.result.bug_report_marked',
      'ui.gm.result.banned',
      'ui.gm.result.banned_permanent',
      'ui.gm.result.not_banned',
    ]);
  });
});

describe('ChatController: /gm super (M4.15)', () => {
  it('toggles from the current server state and sends the command', () => {
    const state = { speed: true, health: false, oneHit: false, speedFactor: 3 };
    const { controller, sent } = setup({ superState: () => state });
    controller.submit('/gm super rychlost');
    controller.submit('/gm super rána');
    controller.submit('/gm super vše');
    controller.submit('/gm super off');
    expect(sent.map((entry) => entry.payload)).toEqual([
      { cmd: 'super_mode', speed: false },
      { cmd: 'super_mode', oneHit: true },
      { cmd: 'super_mode', speed: true, health: true, oneHit: true },
      { cmd: 'super_mode', speed: false, health: false, oneHit: false },
    ]);
  });

  it('shows the resulting state in the Systém tab, but not the answers to the admin panel', () => {
    const { controller, room } = setup();
    const answer = () =>
      room.emit('gm_result', {
        cmd: 'super_mode',
        ok: true,
        i18nKey: 'x',
        params: { speed: 'on', health: 'off', oneHit: 'off' },
      });
    answer();
    expect(linesOf(controller, 'system')).toEqual([]);
    controller.submit('/gm super rychlost');
    answer();
    answer();
    expect(linesOf(controller, 'system')).toEqual(['ui.gm.result.super_changed']);
  });
});
