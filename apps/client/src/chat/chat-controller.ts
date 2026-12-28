/**
 * M4.7 chat controller (docs/milestones/M4.7.md §10, ADR 0023): the glue between the zone room,
 * the chat model and the chat UI. No DOM (tested with a fake room in node):
 * - subscribes `room.onMessage(...)` for the chat messages (`chat_message`, `chat_rejected`,
 *   `chat_status`, `system_msg`, `gm_result`, `block_list`, `social_result`) and the Deník sources
 *   (`xp_gain`, `level_up`, `died`) of the room handed over by `ZoneConnection`'s `onRoom`;
 * - turns what the player typed (`parseChatInput`) into intents sent through
 *   `ZoneConnection.send` (validated with the protocol schemas) or into local notice lines;
 * - feeds speech bubbles (Okolí only, masked per setting) and the HUD toast (social results).
 * The server decides everything (recipients, filter, roles); client masking is cosmetic.
 * Also the Enter / `/` key logic that opens the chat input (`chatKeyAction`, `bindChatKeys`).
 */
import {
  SUPER_STATE_OFF,
  SYSTEM_MESSAGE_KEYS,
  type BlockListMessage,
  type ChatMessage,
  type ChatStatusMessage,
  type ClientMessage,
  type ClientMessageType,
  type GmCommandPayload,
  type ReportCategory,
  type SuperStateMessage,
} from '@ronnage/protocol';
import { type ChatMaskFilter, characterNameKey } from '@ronnage/shared';
import { isQuietCommand, toAdminGmResult } from '../admin/admin-model';
import { superModeCommand } from '../admin/super-mode';
import type { MessageParams, Translate } from '../i18n/translator';
import { isTextEntry } from '../input/escape-key';
import { toDied } from '../net/combat-messages';
import { SERVER_UNAVAILABLE_KEY } from '../net/errors';
import { toLevelUp, toXpGain } from '../net/progress-messages';
import { displayChatText } from './chat-filter';
import { ChatModel, InputHistory, type NewChatLine } from './chat-model';
import {
  toBlockList,
  toChatMessage,
  toChatRejected,
  toChatStatus,
  toSocialResult,
  toSystemMessage,
} from './chat-net';
import type { ChatSettings, ChatSettingsStore } from './chat-settings';
import {
  eventSystemParams,
  journalOfDeath,
  journalOfEventSystem,
  journalOfLevelUp,
  journalOfXpGain,
  RespawnTracker,
  type JournalEntry,
} from './journal';
import { tellSystemLine } from './system-lines';
import { parseChatInput, type ChatIntent, type StickyChannel } from './slash-commands';

/** The part of the Colyseus room the controller reads (fakes in tests). */
export interface ChatRoom {
  onMessage<T>(type: string, callback: (payload: T) => void): unknown;
}

/** `ZoneConnection.send` (false = invalid payload or no room). */
export type ChatSend = <K extends ClientMessageType>(type: K, payload: ClientMessage<K>) => boolean;

/** `WorldView` bubble hook (M4.7 §10.6). */
export interface ChatBubbleSink {
  showChatBubble(entityId: number, text: string): void;
  setChatBubbles(enabled: boolean): void;
}

export interface ChatControllerOptions {
  t: Translate;
  send: ChatSend;
  settings: ChatSettingsStore;
  /** `bakedChatFilter()`; null = no masking possible. */
  filter: ChatMaskFilter | null;
  /**
   * Minutes of the GM quick mute in the name context menu (`bakedContextMuteMinutes()`, from
   * content/moderation.yaml `gm.context_mute_minutes`); null/absent = no quick mute entry.
   */
  contextMuteMinutes?: number | null;
  /** The own character's name (own echoes, own name in the context menu). */
  ownName: string;
  bubbles?: ChatBubbleSink | null;
  /** HUD toast for `social_result` (`WorldHud.showNotice`). */
  toast?: (i18nKey: string, params?: MessageParams) => void;
  /** Epoch ms of local lines (tests pass a fixed clock). */
  now?: () => number;
  /**
   * M4.8 `/sednout` (null = toggle) and `/vstat` (false): `App.requestSit`. Absent = the command
   * is answered like an unknown one.
   */
  sit?: (sit: boolean | null) => void;
  /**
   * M5: display name of an item or currency id (`gm_result` of `/gm give` carries the raw id in
   * `params.item`); absent = the id stays as it is.
   */
  itemName?: (itemId: string) => string;
  /**
   * M7 `/assist <name>`: `App.assist` (takes the named player's target); returns the notice to
   * show (not found, no target) or null when the target was taken. Absent = unknown command.
   */
  assist?: (name: string) => { i18nKey: string; params?: MessageParams } | null;
  /** M4.15 `/gm super` without on/off toggles from this state; absent = all off. */
  superState?: () => SuperStateMessage;
  /** G1: a guest cannot write: the greeting, which explains how, is not for him. */
  silent?: boolean;
}

/** What the input does after `submit`. */
export interface SubmitOutcome {
  /** Clear the input and close it; false keeps the text so the player can fix it. */
  clear: boolean;
}

/** Status before the first `chat_status`: a player without a mute. */
const DEFAULT_STATUS: ChatStatusMessage = { role: 'player', mutedUntil: null };

/** Help lines of `/help` and `/gm help` (local notices, in this order). */
export const CHAT_HELP_KEYS = [
  'ui.chat.help_title',
  'ui.chat.help_say',
  'ui.chat.help_zone',
  'ui.chat.help_whisper',
  'ui.chat.help_reply',
  'ui.chat.help_channel',
  'ui.chat.help_block',
  'ui.chat.help_report',
  // M4.8: `/sednout`.
  'ui.rest.chat_help',
  // M7: `/assist`.
  'ui.skills.assist_help',
  'ui.chat.help_help',
] as const;
export const GM_HELP_KEYS = [
  'ui.gm.help_title',
  'ui.gm.help_kick',
  'ui.gm.help_mute',
  'ui.gm.help_unmute',
  'ui.gm.help_announce',
  'ui.gm.help_teleport',
  'ui.gm.help_summon',
  'ui.gm.help_give',
  // M5.1: `/gm event start|stop|xp`.
  'ui.gm.help_event_start',
  'ui.gm.help_event_stop',
  'ui.gm.help_event_xp',
  // M4.15: the staff test mode.
  'ui.gm.help_super',
] as const;

/** M5.1: an event name key in `gm_result.params.event` (`event.ashen_raid.name`). */
const GM_EVENT_PARAM_KEY = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/u;

/** Notices after which the typed text is kept (the player fixes a typo). */
const KEEP_TEXT_NOTICES = new Set([
  'ui.chat.whisper_usage',
  'ui.chat.name_usage',
  'ui.chat.unknown_command',
  'ui.gm.usage',
  'ui.gm.unknown',
  // M7: `/assist` without a valid name keeps the text.
  'ui.skills.assist_help',
  'error.invalid_message',
]);

class Listeners<T> {
  private readonly set = new Set<(value: T) => void>();
  add(listener: (value: T) => void): () => void {
    this.set.add(listener);
    return () => this.set.delete(listener);
  }
  emit(value: T): void {
    for (const listener of this.set) listener(value);
  }
  clear(): void {
    this.set.clear();
  }
}

export function isStaffRole(role: ChatStatusMessage['role']): boolean {
  return role === 'gm' || role === 'admin';
}

/** The sticky channel restored from the settings (whispers are never stored). */
function stickyOf(settings: ChatSettings): StickyChannel {
  return { channel: settings.channel };
}

export class ChatController {
  readonly model = new ChatModel();
  readonly history = new InputHistory();
  private readonly t: Translate;
  private readonly now: () => number;
  private room: ChatRoom | null = null;
  private stickyChannel: StickyChannel;
  private lastWhisper: string | null = null;
  /** M4.15: `/gm super` commands without an answer yet. */
  private superAsked = 0;
  private chatStatus: ChatStatusMessage = DEFAULT_STATUS;
  private blocks: BlockListMessage = { entries: [], max: 0 };
  private blockedKeys = new Set<string>();
  private readonly respawn = new RespawnTracker();
  private readonly ownKey: string;
  private readonly unsubscribeSettings: () => void;
  private readonly statusListeners = new Listeners<ChatStatusMessage>();
  private readonly blockListeners = new Listeners<BlockListMessage>();
  private readonly stickyListeners = new Listeners<StickyChannel>();
  private readonly reportListeners = new Listeners<string>();
  private destroyed = false;

  constructor(private readonly options: ChatControllerOptions) {
    this.t = options.t;
    this.now = options.now ?? Date.now;
    this.ownKey = characterNameKey(options.ownName);
    this.stickyChannel = stickyOf(options.settings.get());
    options.bubbles?.setChatBubbles(options.settings.get().bubbles);
    let previous = options.settings.get();
    this.unsubscribeSettings = options.settings.subscribe((next) => {
      if (next.bubbles !== previous.bubbles) options.bubbles?.setChatBubbles(next.bubbles);
      previous = next;
    });
  }

  // --- state -------------------------------------------------------------------------------

  get sticky(): StickyChannel {
    return this.stickyChannel;
  }

  get status(): ChatStatusMessage {
    return this.chatStatus;
  }

  get staff(): boolean {
    return isStaffRole(this.chatStatus.role);
  }

  /** Minutes of the context-menu GM mute, null when the build has none (no menu entry). */
  get contextMuteMinutes(): number | null {
    return this.options.contextMuteMinutes ?? null;
  }

  get blockList(): BlockListMessage {
    return this.blocks;
  }

  /** Character name of the last incoming whisper (`/r`). */
  get lastWhisperFrom(): string | null {
    return this.lastWhisper;
  }

  /** True while an active mute is known (`mutedUntil` 0 = permanent, else in the future). */
  mutedAt(nowMs = this.now()): boolean {
    const until = this.chatStatus.mutedUntil;
    return until !== null && (until === 0 || until > nowMs);
  }

  isOwnName(name: string): boolean {
    return characterNameKey(name) === this.ownKey;
  }

  isBlocked(name: string): boolean {
    return this.blockedKeys.has(characterNameKey(name));
  }

  /** The text as shown (profanity masked when the setting is on). */
  displayText(text: string): string {
    return displayChatText(text, this.options.filter, this.options.settings.get().profanityFilter);
  }

  onStatus(listener: (status: ChatStatusMessage) => void): () => void {
    return this.statusListeners.add(listener);
  }

  onBlockList(listener: (list: BlockListMessage) => void): () => void {
    return this.blockListeners.add(listener);
  }

  onSticky(listener: (sticky: StickyChannel) => void): () => void {
    return this.stickyListeners.add(listener);
  }

  /** `/report Jméno` (the UI opens the report dialog). */
  onReportRequest(listener: (name: string) => void): () => void {
    return this.reportListeners.add(listener);
  }

  // --- room --------------------------------------------------------------------------------

  /**
   * The current zone room (`ZoneConnection` `onRoom`), null when gone. Messages of an older room
   * are ignored; a new room forgets the message ids (they restart after a server restart).
   */
  setRoom(room: ChatRoom | null): void {
    if (this.destroyed || room === this.room) return;
    this.room = room;
    this.model.resetDedupe();
    this.respawn.reset();
    this.superAsked = 0;
    if (!room) return;
    const on = <T>(type: string, parse: (value: unknown) => T | null, handle: (value: T) => void) =>
      room.onMessage(type, (payload: unknown) => {
        if (this.room !== room || this.destroyed) return;
        const parsed = parse(payload);
        if (parsed !== null) handle(parsed);
      });
    on('chat_message', toChatMessage, (message) => this.received(message));
    on('chat_rejected', toChatRejected, (message) => {
      const params =
        message.reason === 'rate_limited' && message.retryInS !== undefined
          ? { seconds: message.retryInS, ...message.params }
          : message.params;
      this.notice(message.i18nKey, params, 'error');
    });
    on('chat_status', toChatStatus, (status) => {
      this.chatStatus = status;
      this.statusListeners.emit(status);
    });
    on('system_msg', toSystemMessage, (message) => {
      if (this.options.silent && message.i18nKey === SYSTEM_MESSAGE_KEYS.welcome) return;
      // M5.1: the `name` of an event announcement is an i18n key (translated first); outcomes and
      // XP boost switches also go to the Deník.
      const params = eventSystemParams(message.i18nKey, message.params, this.t);
      this.add({
        kind: 'system',
        ts: this.now(),
        i18nKey: message.i18nKey,
        ...(params ? { params } : {}),
      });
      this.journal(journalOfEventSystem(message.i18nKey, params));
      tellSystemLine({ i18nKey: message.i18nKey, params });
    });
    // M4.12 (docs/milestones/M4.12.md §7.8): the read-only panel commands
    // (`ADMIN_QUIET_GM_COMMANDS`: who, player_lookup, bug_reports_list, bug_report_show, round 2
    // announce_history and maintenance_history) are shown
    // only in the admin panel, not in the Systém tab. `toAdminGmResult` = `toGmResult` + the
    // permanent ban key (`ui.gm.result.banned_permanent`).
    on('gm_result', toAdminGmResult, (result) => {
      if (isQuietCommand(result.cmd)) return;
      // M4.15: the panel shows the answers to its own switches; here only those to `/gm super`.
      if (result.cmd === 'super_mode') {
        if (this.superAsked === 0) return;
        this.superAsked -= 1;
      }
      this.notice(result.i18nKey, this.gmParams(result.params), result.ok ? 'info' : 'error');
    });
    on('block_list', toBlockList, (list) => {
      this.blocks = list;
      this.blockedKeys = new Set(list.entries.map((entry) => characterNameKey(entry.name)));
      this.blockListeners.emit(list);
    });
    on('social_result', toSocialResult, (result) => {
      this.notice(result.i18nKey, result.params, result.ok ? 'info' : 'error');
      this.options.toast?.(result.i18nKey, result.params);
    });
    on('xp_gain', toXpGain, (message) => this.journal(journalOfXpGain(message)));
    on('level_up', toLevelUp, (message) => this.journal(journalOfLevelUp(message)));
    on('died', toDied, (message) => {
      if (this.respawn.isNewDeath()) this.journal(journalOfDeath(message, this.t));
    });
  }

  /**
   * M5: `/gm give` results name the item by id: translate it through the item catalog. M5.1: the
   * `event` param of the event commands is the event's name key: translate it.
   */
  private gmParams(params: MessageParams | undefined): MessageParams | undefined {
    if (!params) return params;
    const out: MessageParams = { ...params };
    const { item, event } = params;
    if (typeof item === 'string' && this.options.itemName) out.item = this.options.itemName(item);
    if (typeof event === 'string' && GM_EVENT_PARAM_KEY.test(event)) out.event = this.t(event);
    return out;
  }

  /** M5: a Deník line from outside the chat messages (loot, consumed and destroyed items). */
  addJournal(entry: JournalEntry | null): void {
    this.journal(entry);
  }

  /** The own `dead` flag from the state (respawn line in the Deník). */
  ownDeadChanged(dead: boolean): void {
    this.journal(this.respawn.update(dead));
  }

  private received(message: ChatMessage): void {
    const own = this.isOwnName(message.fromName);
    // The server never delivers lines of blocked accounts; this only covers the race right after
    // a block (lines already on the wire).
    if (!own && this.isBlocked(message.fromName)) return;
    const line = this.model.add({ kind: 'chat', ts: message.ts, message, own });
    if (!line) return;
    if (message.channel === 'whisper' && !own) this.lastWhisper = message.fromName;
    const settings = this.options.settings.get();
    if (message.channel === 'say' && message.fromEntityId !== undefined && settings.bubbles) {
      this.options.bubbles?.showChatBubble(message.fromEntityId, this.displayText(message.text));
    }
  }

  // --- input -------------------------------------------------------------------------------

  /** Performs what the player typed (Enter in the input). */
  submit(raw: string): SubmitOutcome {
    const intent = parseChatInput(raw, {
      sticky: this.stickyChannel,
      lastWhisperFrom: this.lastWhisper,
    });
    const outcome = this.perform(intent);
    if (outcome.clear && intent.kind !== 'empty') this.history.push(raw);
    return outcome;
  }

  private perform(intent: ChatIntent): SubmitOutcome {
    switch (intent.kind) {
      case 'empty':
        return { clear: true };
      case 'send':
        return { clear: this.sendOrNotice('chat', intent.payload) };
      case 'sticky':
        this.setSticky(intent.sticky);
        return { clear: true };
      case 'block':
        return { clear: this.block(intent.name) };
      case 'unblock':
        return { clear: this.unblock(intent.name) };
      case 'report':
        this.reportListeners.emit(intent.name);
        return { clear: true };
      case 'help':
        this.help(this.staff);
        return { clear: true };
      case 'gm_help':
        this.lines(GM_HELP_KEYS);
        return { clear: true };
      case 'gm':
        return { clear: this.gm(intent.payload) };
      case 'gm_super': {
        const state = this.options.superState?.() ?? SUPER_STATE_OFF;
        const sent = this.gm(superModeCommand(intent.target, intent.on, state));
        if (sent) this.superAsked += 1;
        return { clear: sent };
      }
      case 'sit':
        if (!this.options.sit) {
          this.notice('ui.chat.unknown_command', { command: '/sednout' }, 'error');
          return { clear: false };
        }
        this.options.sit(intent.sit);
        return { clear: true };
      case 'assist': {
        if (!this.options.assist) {
          this.notice('ui.chat.unknown_command', { command: '/assist' }, 'error');
          return { clear: false };
        }
        const result = this.options.assist(intent.name);
        if (result) this.notice(result.i18nKey, result.params, 'error');
        return { clear: true };
      }
      case 'notice': {
        const params = intent.usageKey
          ? { ...intent.params, usage: this.t(intent.usageKey) }
          : intent.params;
        this.notice(intent.i18nKey, params, 'error');
        return { clear: !KEEP_TEXT_NOTICES.has(intent.i18nKey) };
      }
    }
  }

  /** Channel pill click: Okolí → Zóna → Okolí (a whisper goes back to Okolí). */
  cycleChannel(): StickyChannel {
    this.setSticky(this.stickyChannel.channel === 'say' ? { channel: 'zone' } : { channel: 'say' });
    return this.stickyChannel;
  }

  setSticky(sticky: StickyChannel): void {
    this.stickyChannel = sticky;
    if (sticky.channel !== 'whisper') this.options.settings.update({ channel: sticky.channel });
    this.stickyListeners.emit(sticky);
  }

  /** Text that prefills the input for "Šeptat" (`/w Jméno `). */
  whisperDraft(name: string): string {
    return `/w ${name} `;
  }

  block(name: string): boolean {
    return this.sendOrNotice('block', { name });
  }

  unblock(name: string): boolean {
    return this.sendOrNotice('unblock', { name });
  }

  report(name: string, category: ReportCategory, note?: string): boolean {
    const trimmed = note?.trim();
    return this.sendOrNotice('report_player', {
      name,
      category,
      ...(trimmed ? { note: trimmed } : {}),
    });
  }

  gm(payload: GmCommandPayload): boolean {
    return this.sendOrNotice('gm_command', payload);
  }

  /** Context-menu GM actions (staff only; the server re-checks the role). */
  gmQuick(cmd: 'mute' | 'kick' | 'teleport_to' | 'summon', target: string): boolean {
    if (cmd === 'mute') {
      const minutes = this.contextMuteMinutes;
      return minutes !== null && this.gm({ cmd, target, minutes });
    }
    return this.gm({ cmd, target });
  }

  /** `/help`: the chat help, staff also the GM help. */
  help(staff: boolean): void {
    this.lines(CHAT_HELP_KEYS);
    if (staff) this.lines(GM_HELP_KEYS);
  }

  destroy(): void {
    this.destroyed = true;
    this.room = null;
    this.unsubscribeSettings();
    this.statusListeners.clear();
    this.blockListeners.clear();
    this.stickyListeners.clear();
    this.reportListeners.clear();
  }

  // --- lines -------------------------------------------------------------------------------

  /** A local notice line (never sent). */
  notice(i18nKey: string, params?: MessageParams, tone: 'info' | 'error' = 'info'): void {
    this.add({ kind: 'local', ts: this.now(), i18nKey, tone, ...(params ? { params } : {}) });
  }

  private lines(keys: readonly string[]): void {
    for (const key of keys) this.notice(key);
  }

  private journal(entry: JournalEntry | null): void {
    if (!entry) return;
    this.add({
      kind: 'journal',
      ts: this.now(),
      i18nKey: entry.i18nKey,
      ...(entry.params ? { params: entry.params } : {}),
    });
  }

  private add(line: NewChatLine): void {
    if (!this.destroyed) this.model.add(line);
  }

  private sendOrNotice<K extends ClientMessageType>(type: K, payload: ClientMessage<K>): boolean {
    if (this.options.send(type, payload)) return true;
    this.notice(SERVER_UNAVAILABLE_KEY, undefined, 'error');
    return false;
  }
}

// --- keys --------------------------------------------------------------------------------------

/** The parts of a `KeyboardEvent` the chat key logic reads (plain objects in tests). */
export interface ChatKeyEvent {
  key: string;
  code: string;
  repeat: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
  target: unknown;
}

export interface ChatKeyState {
  /** World screen, joined, no game menu and no overlay open (`App.inWorld`). */
  canOpen: boolean;
  /** The key code is bound to a game action (`/` then stays the player's key binding). */
  isBound?: (code: string) => boolean;
}

/** Roles of focusable widgets that use Enter themselves. */
const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'tab',
  'option',
  'menuitem',
  'checkbox',
  'radio',
  'switch',
  'slider',
  'combobox',
  'textbox',
]);
const INTERACTIVE_TAGS = new Set(['BUTTON', 'A', 'SELECT', 'TEXTAREA', 'INPUT', 'SUMMARY']);

/**
 * True when the key goes to a focused widget (text field, button, link, tab…): Enter there is
 * its own (activate, submit), never "open the chat". Duck-typed for node tests.
 */
export function isInteractiveTarget(target: unknown): boolean {
  if (isTextEntry(target)) return true;
  if (typeof target !== 'object' || target === null) return false;
  const element = target as { tagName?: unknown; getAttribute?: unknown };
  const tag = typeof element.tagName === 'string' ? element.tagName.toUpperCase() : '';
  if (INTERACTIVE_TAGS.has(tag)) return true;
  if (typeof element.getAttribute !== 'function') return false;
  const role = (element.getAttribute as (name: string) => string | null).call(target, 'role');
  return role !== null && INTERACTIVE_ROLES.has(role);
}

/**
 * Enter / NumpadEnter (without Ctrl, Alt or Cmd) opens the chat input, `/` opens it with `/` typed; only in
 * the world with nothing open above it, never on repeat, during an IME composition or while a
 * widget has the focus.
 */
export function chatKeyAction(event: ChatKeyEvent, state: ChatKeyState): 'open' | 'slash' | null {
  if (!state.canOpen || event.repeat || event.isComposing === true) return null;
  if (isInteractiveTarget(event.target)) return null;
  const enter = event.key === 'Enter' || event.code === 'Enter' || event.code === 'NumpadEnter';
  if (enter) {
    // Shift may be down in a fight: it shows the second page of the bar (R2.1).
    if (event.ctrlKey || event.altKey || event.metaKey) return null;
    return state.isBound?.(event.code) === true ? null : 'open';
  }
  // `/` may need Shift or AltGr (Ctrl+Alt) on some layouts; plain Ctrl/Meta shortcuts are not ours.
  if (event.key === '/' && !event.metaKey && (!event.ctrlKey || event.altKey)) {
    return state.isBound?.(event.code) === true ? null : 'slash';
  }
  return null;
}

/**
 * Window `keydown` in the bubble phase (after the capture-phase Esc listener and the world
 * input, which ignores text entries). Returns the unbind function.
 */
export function bindChatKeys(
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
  options: {
    state: () => ChatKeyState;
    open: (prefill: string) => void;
  },
): () => void {
  const onKeyDown = (event: Event) => {
    const key = event as KeyboardEvent;
    const action = chatKeyAction(key, options.state());
    if (!action) return;
    key.preventDefault();
    options.open(action === 'slash' ? '/' : '');
  };
  target.addEventListener('keydown', onKeyDown);
  return () => target.removeEventListener('keydown', onKeyDown);
}
