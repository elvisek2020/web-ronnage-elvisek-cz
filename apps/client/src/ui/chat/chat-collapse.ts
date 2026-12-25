/**
 * Chat collapse (M4.8.1, docs/modules/client-chat.md): pure, no DOM. The chat
 * panel can be hidden to a small tab in the bottom-left corner (header button, the tab itself or
 * the rebindable key `chat_toggle`, default H). The choice is kept in the chat settings
 * (`ronnage.chat.v1` field `collapsed`).
 *
 * - `collapsed` is the stored choice; `peeking` is a temporary expansion while the input is open
 *   (Enter or `/` while collapsed): the panel shows while typing and hides again after a send,
 *   Esc or when the focus leaves the panel (a click into the world).
 * - `unseen` counts the lines that arrived while the panel was hidden (badge on the tab, across
 *   every channel): incoming chat messages and system lines; own echoes, local notices and the
 *   Deník are not messages and never count. Showing the panel (expand or peek) resets it.
 * - M6.7: under fingers a folded panel is its line for writing instead of the tab, and that is how it starts; the choice
 *   there is a field of its own (`collapsedTouch`), so the computer of the same player keeps its own.
 * - Speech bubbles are not affected (they follow the `bubbles` setting only).
 */
import type { ChatLine } from '../../chat/chat-model';
import type { ChatSettingsStore } from '../../chat/chat-settings';
import { isBindableCode, type KeyBindings } from '../../input/keymap';
import { isTouchMode } from '../../input/touch-mode';
import { isWorldThrough } from '../../input/world-through';

/** Badge text cap (like the tab badges of the panel). */
export const COLLAPSED_BADGE_MAX = 99;

/** Where the collapse choice is stored (the chat settings, see `chatSettingsCollapseStorage`). */
export interface ChatCollapseStorage {
  load(): boolean;
  save(collapsed: boolean): void;
}

/** The collapse choice in the chat settings (`ronnage.chat.v1` fields `collapsed`, under fingers `collapsedTouch`). */
export function chatSettingsCollapseStorage(settings: ChatSettingsStore): ChatCollapseStorage {
  return {
    load: () => {
      const { collapsed, collapsedTouch } = settings.get();
      return isTouchMode() ? (collapsedTouch ?? true) : collapsed;
    },
    save: (collapsed) =>
      settings.update(isTouchMode() ? { collapsedTouch: collapsed } : { collapsed }),
  };
}

export interface ChatCollapseSnapshot {
  /** The stored choice: the panel is hidden to the tab. */
  readonly collapsed: boolean;
  /** Shown temporarily while the input is open (only while `collapsed`). */
  readonly peeking: boolean;
  /** The full panel is visible (`!collapsed || peeking`). */
  readonly expanded: boolean;
  /** Lines that arrived while the panel was hidden. */
  readonly unseen: number;
}

/** True when a line counts for the collapsed badge (a message the player has not seen). */
export function countsAsUnseen(line: ChatLine): boolean {
  if (line.kind === 'chat') return !line.own;
  return line.kind === 'system';
}

/** Badge text of the collapsed tab (`99+` above the cap, empty for none). */
export function collapsedBadgeText(unseen: number): string {
  if (unseen <= 0) return '';
  return unseen > COLLAPSED_BADGE_MAX ? `${COLLAPSED_BADGE_MAX}+` : String(unseen);
}

/**
 * Does a press on `target` leave the panel for the world (which ends a peek)? Everything outside the
 * panel and (M4.13) the empty part of its message list, where the press belongs to the world.
 */
export function pressLeavesPanel(
  panel: { contains(node: Node | null): boolean },
  target: EventTarget | null,
): boolean {
  return isWorldThrough(target) || !panel.contains(target as Node | null);
}

export class ChatCollapseModel {
  private collapsedValue = false;
  private peekingValue = false;
  private unseenValue = 0;
  private readonly listeners = new Set<(state: ChatCollapseSnapshot) => void>();

  constructor(private readonly storage: ChatCollapseStorage | null = null) {
    try {
      this.collapsedValue = storage?.load() === true;
    } catch {
      // A blocked storage: start expanded.
    }
  }

  get collapsed(): boolean {
    return this.collapsedValue;
  }

  get peeking(): boolean {
    return this.peekingValue;
  }

  get expanded(): boolean {
    return !this.collapsedValue || this.peekingValue;
  }

  get unseen(): number {
    return this.unseenValue;
  }

  snapshot(): ChatCollapseSnapshot {
    return {
      collapsed: this.collapsedValue,
      peeking: this.peekingValue,
      expanded: this.expanded,
      unseen: this.unseenValue,
    };
  }

  subscribe(listener: (state: ChatCollapseSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Header button, the tab or the `chat_toggle` key: hide a visible panel, show a hidden one. */
  toggle(): void {
    if (this.expanded) this.collapse();
    else this.expand();
  }

  /** Hides the panel to the tab (also ends a peek) and stores the choice. */
  collapse(): void {
    this.apply(true, false, this.unseenValue);
  }

  /** Shows the panel for good, stores the choice and clears the badge. */
  expand(): void {
    this.apply(false, false, 0);
  }

  /**
   * The input is being opened (Enter, `/`, Šeptat): a collapsed panel shows temporarily. The
   * stored choice does not change. Returns true when the panel was hidden before.
   */
  peek(): boolean {
    if (!this.collapsedValue || this.peekingValue) return false;
    this.apply(true, true, 0);
    return true;
  }

  /** The input was closed (send, Esc, focus left the panel): a peek ends, the panel hides again. */
  endPeek(): void {
    if (!this.peekingValue) return;
    this.apply(true, false, this.unseenValue);
  }

  /** A line was added to the chat model: counted while the panel is hidden. */
  lineAdded(line: ChatLine): void {
    if (this.expanded || !countsAsUnseen(line)) return;
    this.apply(this.collapsedValue, this.peekingValue, this.unseenValue + 1);
  }

  private apply(collapsed: boolean, peeking: boolean, unseen: number): void {
    const changedChoice = collapsed !== this.collapsedValue;
    if (!changedChoice && peeking === this.peekingValue && unseen === this.unseenValue) {
      return;
    }
    this.collapsedValue = collapsed;
    this.peekingValue = peeking;
    this.unseenValue = unseen;
    if (changedChoice) {
      try {
        this.storage?.save(collapsed);
      } catch {
        // A storage failure keeps the choice for this page only.
      }
    }
    const state = this.snapshot();
    for (const listener of this.listeners) listener(state);
  }
}

/** The parts of a `KeyboardEvent` `chatToggleKeyAction` reads (fakes in tests). */
export interface ChatToggleKeyEvent {
  code: string;
  repeat: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  isComposing?: boolean;
  target: unknown;
}

/** True for a form field: typing there never toggles the chat (like the world keys). */
export function isFormField(target: unknown): boolean {
  if (typeof target !== 'object' || target === null) return false;
  const element = target as { tagName?: unknown; isContentEditable?: unknown };
  if (element.isContentEditable === true) return true;
  const tag = typeof element.tagName === 'string' ? element.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/**
 * The `chat_toggle` key (rebindable, `input/keymap.ts`): fires once per keydown of a bound key,
 * only in the world with nothing open above it (`canToggle` = `App.inWorld`), never with
 * Ctrl/Alt/Meta, on auto-repeat, during an IME composition or while typing into a field.
 */
export function chatToggleKeyAction(
  event: ChatToggleKeyEvent,
  state: { canToggle: boolean; bindings: KeyBindings },
): boolean {
  if (!state.canToggle || event.repeat || event.isComposing === true) return false;
  if (event.ctrlKey || event.altKey || event.metaKey) return false;
  if (isFormField(event.target)) return false;
  return isBindableCode(event.code) && state.bindings.chat_toggle.includes(event.code);
}
