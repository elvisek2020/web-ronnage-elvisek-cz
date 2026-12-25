/**
 * M4.7 chat settings (docs/milestones/M4.7.md §10.4, ADR 0023 §7): font size, bubbles, profanity
 * masking and the sticky channel, stored under their OWN `localStorage` key `ronnage.chat.v1` so
 * the main settings (`ronnage.settings.v1`, whose version M4.6 changes) stay untouched. Loading
 * salvages valid fields, gives the rest their defaults, ignores a newer version and validates the
 * result with Zod (like `settings/settings-store.ts`); every `set()` is validated too. Storage
 * failures (private mode, quota) fall back to memory.
 *
 * Chat collapse (M4.8.1): field `collapsed` (the panel is hidden to a tab,
 * `ui/chat/chat-collapse.ts`). Additive: older records without it salvage to `false`, so the
 * version stays 1.
 *
 * M6.7: under fingers the chat starts folded to its line, so that choice is a field of its own. It belongs to the device
 * like the quality (not to the account, `account-settings/sections.ts`) and is written only there.
 */
import { z } from 'zod';

export const CHAT_SETTINGS_STORAGE_KEY = 'ronnage.chat.v1';
export const CHAT_SETTINGS_VERSION = 1;

export const CHAT_FONT_SIZES = ['small', 'medium', 'large'] as const;
export type ChatFontSize = (typeof CHAT_FONT_SIZES)[number];

export const ChatSettingsSchema = z.strictObject({
  version: z.literal(CHAT_SETTINGS_VERSION),
  /** 12 / 14 / 16 px (`.chat[data-font]` in chat.css). */
  fontSize: z.enum(CHAT_FONT_SIZES),
  /** Speech bubbles above heads (Okolí). */
  bubbles: z.boolean(),
  /** Client-side masking of `moderation.filter.profanity` words (on top of the server filter). */
  profanityFilter: z.boolean(),
  /** The sticky channel restored with the page (a whisper target is never stored). */
  channel: z.enum(['say', 'zone']),
  /** The panel is hidden to the small tab bottom-left (`ui/chat/chat-collapse.ts`). */
  collapsed: z.boolean(),
  /** The same in the touch mode; absent = nobody has chosen yet, folded. */
  collapsedTouch: z.boolean().optional(),
});
export type ChatSettings = z.output<typeof ChatSettingsSchema>;

export const DEFAULT_CHAT_SETTINGS: ChatSettings = Object.freeze({
  version: CHAT_SETTINGS_VERSION,
  fontSize: 'medium',
  bubbles: true,
  profanityFilter: true,
  channel: 'say',
  collapsed: false,
});

export type ChatSettingsStorage = Pick<Storage, 'getItem' | 'setItem'>;

export interface ChatSettingsStore {
  get(): ChatSettings;
  /** Validated (invalid input throws and keeps the old value), persisted, subscribers notified. */
  set(next: ChatSettings): void;
  /** M4.16: reads the stored record again (another tab wrote it), notifies subscribers, never writes. */
  reread(): void;
  /** Shallow update of some fields. */
  update(patch: Partial<Omit<ChatSettings, 'version'>>): void;
  subscribe(listener: (settings: ChatSettings) => void): () => void;
}

/**
 * Settings from a stored JSON string: valid fields are kept, the rest gets the defaults; garbage,
 * another type or a newer version give the defaults.
 */
export function parseChatSettings(raw: string | null): ChatSettings {
  if (raw === null) return DEFAULT_CHAT_SETTINGS;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return DEFAULT_CHAT_SETTINGS;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return DEFAULT_CHAT_SETTINGS;
  }
  const stored = value as Record<string, unknown>;
  if (typeof stored.version === 'number' && stored.version > CHAT_SETTINGS_VERSION) {
    return DEFAULT_CHAT_SETTINGS;
  }
  const pick = <K extends keyof ChatSettings>(key: K, valid: (v: unknown) => boolean) =>
    (valid(stored[key]) ? stored[key] : DEFAULT_CHAT_SETTINGS[key]) as ChatSettings[K];
  const salvaged = {
    version: CHAT_SETTINGS_VERSION,
    fontSize: pick('fontSize', (v) => CHAT_FONT_SIZES.includes(v as ChatFontSize)),
    bubbles: pick('bubbles', (v) => typeof v === 'boolean'),
    profanityFilter: pick('profanityFilter', (v) => typeof v === 'boolean'),
    channel: pick('channel', (v) => v === 'say' || v === 'zone'),
    collapsed: pick('collapsed', (v) => typeof v === 'boolean'),
    ...(typeof stored.collapsedTouch === 'boolean'
      ? { collapsedTouch: stored.collapsedTouch }
      : {}),
  };
  const parsed = ChatSettingsSchema.safeParse(salvaged);
  return parsed.success ? Object.freeze(parsed.data) : DEFAULT_CHAT_SETTINGS;
}

/** `window.localStorage`, or null when blocked or outside a browser (memory only). */
export function browserChatStorage(): ChatSettingsStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function createChatSettingsStore(options: {
  storage: ChatSettingsStorage | null;
  key?: string;
}): ChatSettingsStore {
  const key = options.key ?? CHAT_SETTINGS_STORAGE_KEY;
  let storage = options.storage;
  const read = (): string | null => {
    try {
      return storage?.getItem(key) ?? null;
    } catch {
      storage = null;
      return null;
    }
  };
  /** The stored text this page read or wrote last: another one was written by another tab. */
  let seen = read();
  let current = parseChatSettings(seen);
  const listeners = new Set<(settings: ChatSettings) => void>();
  const take = (next: ChatSettings) => {
    const changed = JSON.stringify(next) !== JSON.stringify(current);
    current = next;
    if (changed) for (const listener of listeners) listener(current);
  };

  const set = (next: ChatSettings) => {
    let parsed = Object.freeze(ChatSettingsSchema.parse(next));
    const stored = read();
    if (stored !== null && stored !== seen) {
      // Only what differs from `current` is a change; the rest is as the other tab left it.
      const changes = Object.entries(parsed).filter(
        ([field, value]) => current[field as keyof ChatSettings] !== value,
      );
      const base = { ...parseChatSettings(stored), ...Object.fromEntries(changes) };
      parsed = Object.freeze(ChatSettingsSchema.parse(base));
    }
    const text = JSON.stringify(parsed);
    try {
      storage?.setItem(key, text);
      seen = text;
    } catch {
      // Quota or a disabled storage: the settings stay in memory for this page.
    }
    take(parsed);
  };

  return {
    get: () => current,
    set,
    reread() {
      const stored = read();
      if (stored === null || stored === seen) return;
      seen = stored;
      take(parseChatSettings(stored));
    },
    update(patch) {
      set({ ...current, ...patch, version: CHAT_SETTINGS_VERSION });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
