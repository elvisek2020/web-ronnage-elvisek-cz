/**
 * M4.7 chat log model (docs/milestones/M4.7.md §10.1–§10.2, ADR 0023): pure, no DOM. Holds the
 * lines of the chat panel per tab (Vše, Okolí, Zóna, Šepot, Systém, Deník), the unread counters,
 * the active tab, the dedupe of `chat_message` ids, the scroll lock state and the input history.
 * The panel (`ui/chat/chat-panel.ts`) renders it; texts are translated only at render time and
 * always written through `textContent`.
 */
import type { ChatMessage } from '@ronnage/protocol';
import type { MessageParams } from '../i18n/translator';
import { JOURNAL_CAP } from './journal';

/** Tabs in display order (labels `ui.chat.tab_<id>`). */
export const CHAT_TABS = ['all', 'say', 'zone', 'whisper', 'system', 'journal'] as const;
export type ChatTab = (typeof CHAT_TABS)[number];

/** Lines kept per tab; the oldest is dropped first. */
export const CHAT_TAB_CAP = 300;
/** `chat_message` ids remembered for the dedupe (per room). */
export const CHAT_DEDUPE_CAP = 1000;
/** Sent lines remembered for ↑/↓ in the input. */
export const INPUT_HISTORY_CAP = 20;
/** The list counts as "at the bottom" within this many CSS pixels (auto-scroll). */
export const SCROLL_BOTTOM_THRESHOLD_PX = 8;

interface LineBase {
  /** Local increasing number (stable DOM key, order). */
  seq: number;
  /** Epoch ms (server `ts` for chat lines, the local clock for the rest). */
  ts: number;
}

/** A delivered `chat_message` (incoming or the own echo). */
export interface ChatLineChat extends LineBase {
  kind: 'chat';
  message: ChatMessage;
  /** The own echo (sent by this client's character). */
  own: boolean;
}

/**
 * A translated-at-render line: `system` (`system_msg`), `journal` (Deník: XP, level, death,
 * respawn) or `local` (client notices: rejections, results, usage, help; never sent).
 */
export interface ChatLineText extends LineBase {
  kind: 'system' | 'journal' | 'local';
  i18nKey: string;
  params?: MessageParams;
  /** `local` only: `error` for refusals (styled as a warning). */
  tone?: 'info' | 'error';
}

export type ChatLine = ChatLineChat | ChatLineText;

/** Input of `ChatModel.add` (the model assigns `seq`). */
export type NewChatLine =
  Omit<ChatLineChat, 'seq'> | (Omit<ChatLineText, 'seq'> & { kind: ChatLineText['kind'] });

/** One change of the model, for the panel. */
export type ChatModelChange =
  | {
      type: 'line';
      line: ChatLine;
      /** Tabs the line was added to. */
      tabs: readonly ChatTab[];
      /** Tabs whose oldest line was dropped by the cap (the panel removes it from the DOM). */
      dropped: readonly ChatTab[];
    }
  | { type: 'active'; tab: ChatTab }
  | { type: 'unread' };

/**
 * Tabs that show a line: chat lines in Vše and their channel tab, system lines in Vše and Systém,
 * Deník lines only in Deník; local notices in Vše and Systém and, so the player sees the answer
 * where they are typing, in the active channel tab.
 */
export function tabsOf(line: NewChatLine, active: ChatTab): ChatTab[] {
  switch (line.kind) {
    case 'chat':
      return ['all', line.message.channel];
    case 'system':
      return ['all', 'system'];
    case 'journal':
      return ['journal'];
    case 'local':
      return active === 'say' || active === 'zone' || active === 'whisper'
        ? ['all', 'system', active]
        : ['all', 'system'];
  }
}

/** Own echoes and local notices never count as unread. */
function countsAsUnread(line: NewChatLine): boolean {
  if (line.kind === 'local') return false;
  if (line.kind === 'chat') return !line.own;
  return true;
}

function emptyRecord<T>(value: () => T): Record<ChatTab, T> {
  return Object.fromEntries(CHAT_TABS.map((tab) => [tab, value()])) as Record<ChatTab, T>;
}

export class ChatModel {
  private readonly lines: Record<ChatTab, ChatLine[]> = emptyRecord<ChatLine[]>(() => []);
  private readonly unread: Record<ChatTab, number> = emptyRecord(() => 0);
  private readonly seen = new Set<number>();
  private readonly seenOrder: number[] = [];
  private readonly listeners = new Set<(change: ChatModelChange) => void>();
  private active: ChatTab = 'all';
  private seq = 0;

  /** `cap` lines per tab; the Deník keeps `journalCap` (`JOURNAL_CAP`, session only). */
  constructor(
    private readonly cap = CHAT_TAB_CAP,
    private readonly journalCap = JOURNAL_CAP,
  ) {}

  get activeTab(): ChatTab {
    return this.active;
  }

  /** Lines of a tab, oldest first. */
  linesOf(tab: ChatTab): readonly ChatLine[] {
    return this.lines[tab];
  }

  unreadOf(tab: ChatTab): number {
    return this.unread[tab];
  }

  /**
   * Adds a line to its tabs (`tabsOf`). A `chat` line whose `message.id` was seen in this room is
   * dropped (returns null).
   */
  add(input: NewChatLine): ChatLine | null {
    if (input.kind === 'chat') {
      if (this.seen.has(input.message.id)) return null;
      this.remember(input.message.id);
    }
    const line: ChatLine = { ...input, seq: ++this.seq };
    const tabs = tabsOf(input, this.active);
    const dropped: ChatTab[] = [];
    let unreadChanged = false;
    for (const tab of tabs) {
      const list = this.lines[tab];
      list.push(line);
      if (list.length > (tab === 'journal' ? this.journalCap : this.cap)) {
        list.shift();
        dropped.push(tab);
      }
      if (tab !== this.active && countsAsUnread(input)) {
        this.unread[tab]++;
        unreadChanged = true;
      }
    }
    this.emit({ type: 'line', line, tabs, dropped });
    if (unreadChanged) this.emit({ type: 'unread' });
    return line;
  }

  /** Switches the visible tab and marks it read. */
  setActive(tab: ChatTab): void {
    const changed = tab !== this.active;
    this.active = tab;
    const hadUnread = this.unread[tab] > 0;
    this.unread[tab] = 0;
    if (changed) this.emit({ type: 'active', tab });
    if (hadUnread) this.emit({ type: 'unread' });
  }

  /** A new room: message ids start again after a server restart, so forget the seen ones. */
  resetDedupe(): void {
    this.seen.clear();
    this.seenOrder.length = 0;
  }

  subscribe(listener: (change: ChatModelChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private remember(id: number): void {
    this.seen.add(id);
    this.seenOrder.push(id);
    while (this.seenOrder.length > CHAT_DEDUPE_CAP) {
      const oldest = this.seenOrder.shift();
      if (oldest !== undefined) this.seen.delete(oldest);
    }
  }

  private emit(change: ChatModelChange): void {
    for (const listener of this.listeners) listener(change);
  }
}

/** True when the list is scrolled to its end (within `threshold` px). */
export function isNearBottom(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
  threshold = SCROLL_BOTTOM_THRESHOLD_PX,
): boolean {
  return scrollHeight - clientHeight - scrollTop <= threshold;
}

/**
 * Scroll lock: new lines scroll the list only while it sits at the bottom; otherwise the panel
 * shows "Nové zprávy ↓" (`ui.chat.new_messages`) until the player scrolls down or clicks it.
 */
export class ScrollLock {
  private pinned = true;
  private unseen = false;

  /** "Nové zprávy ↓" is shown. */
  get hasUnseen(): boolean {
    return this.unseen;
  }

  get atBottom(): boolean {
    return this.pinned;
  }

  /** The player scrolled; `atBottom` from `isNearBottom`. */
  scrolled(atBottom: boolean): void {
    this.pinned = atBottom;
    if (atBottom) this.unseen = false;
  }

  /** A line was appended to the visible list: scroll down (pinned) or mark it unseen. */
  appended(): 'scroll' | 'mark' {
    if (this.pinned) return 'scroll';
    this.unseen = true;
    return 'mark';
  }

  /**
   * M4.13: the list changed its height (window size, UI scale, a panel over it). A pinned list
   * scrolls to its end again (`'scroll'`); any other keeps its place, `nearBottom` = where it is now.
   */
  resized(nearBottom: boolean): 'scroll' | 'keep' {
    if (this.pinned) return 'scroll';
    this.scrolled(nearBottom);
    return 'keep';
  }

  /** "Nové zprávy ↓" or a tab switch: jump to the bottom. */
  jump(): void {
    this.pinned = true;
    this.unseen = false;
  }
}

/** ↑/↓ in the chat input: the last `cap` sent lines, newest last; the draft is kept aside. */
export class InputHistory {
  private readonly entries: string[] = [];
  /** Index into `entries` while browsing; `entries.length` = the draft. */
  private cursor = 0;
  private draft = '';

  constructor(private readonly cap = INPUT_HISTORY_CAP) {}

  get size(): number {
    return this.entries.length;
  }

  /** Remembers a sent line (no consecutive duplicates) and stops browsing. */
  push(line: string): void {
    const value = line.trim();
    if (value !== '' && this.entries.at(-1) !== value) {
      this.entries.push(value);
      while (this.entries.length > this.cap) this.entries.shift();
    }
    this.cursor = this.entries.length;
    this.draft = '';
  }

  /** ↑: the previous line (`current` is kept as the draft when browsing starts); null = none. */
  previous(current: string): string | null {
    if (this.cursor === 0 || this.entries.length === 0) return null;
    if (this.cursor >= this.entries.length) {
      this.draft = current;
      this.cursor = this.entries.length;
    }
    this.cursor--;
    return this.entries[this.cursor] ?? null;
  }

  /** ↓: the next line, the draft after the newest one; null when not browsing. */
  next(): string | null {
    if (this.cursor >= this.entries.length) return null;
    this.cursor++;
    return this.cursor === this.entries.length ? this.draft : (this.entries[this.cursor] ?? null);
  }

  /** Stops browsing (the input was closed or edited). */
  reset(): void {
    this.cursor = this.entries.length;
    this.draft = '';
  }
}
