import { describe, expect, it, vi } from 'vitest';
import {
  CHAT_SETTINGS_STORAGE_KEY,
  DEFAULT_CHAT_SETTINGS,
  createChatSettingsStore,
  parseChatSettings,
  type ChatSettingsStorage,
} from './chat-settings';

function memoryStorage(initial?: string): ChatSettingsStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(CHAT_SETTINGS_STORAGE_KEY, initial);
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
}

describe('parseChatSettings', () => {
  it('gives the defaults for nothing, garbage, other types and newer versions', () => {
    expect(DEFAULT_CHAT_SETTINGS).toEqual({
      version: 1,
      fontSize: 'medium',
      bubbles: true,
      profanityFilter: true,
      channel: 'say',
      collapsed: false,
    });
    expect(parseChatSettings(null)).toEqual(DEFAULT_CHAT_SETTINGS);
    expect(parseChatSettings('{oops')).toEqual(DEFAULT_CHAT_SETTINGS);
    expect(parseChatSettings('[1,2]')).toEqual(DEFAULT_CHAT_SETTINGS);
    expect(parseChatSettings('"text"')).toEqual(DEFAULT_CHAT_SETTINGS);
    expect(parseChatSettings(JSON.stringify({ version: 2, fontSize: 'large' }))).toEqual(
      DEFAULT_CHAT_SETTINGS,
    );
  });

  it('salvages valid fields and defaults the rest', () => {
    expect(
      parseChatSettings(
        JSON.stringify({ version: 1, fontSize: 'large', bubbles: 'yes', channel: 'zone', x: 1 }),
      ),
    ).toEqual({ ...DEFAULT_CHAT_SETTINGS, fontSize: 'large', channel: 'zone' });
    expect(
      parseChatSettings(
        JSON.stringify({ fontSize: 'huge', profanityFilter: false, channel: 'whisper' }),
      ),
    ).toEqual({ ...DEFAULT_CHAT_SETTINGS, profanityFilter: false });
  });
});

describe('chat collapse field', () => {
  it('salvages `collapsed` (absent or invalid = false) without a version change', () => {
    expect(parseChatSettings(JSON.stringify({ version: 1, collapsed: true })).collapsed).toBe(true);
    expect(parseChatSettings(JSON.stringify({ version: 1, collapsed: 'yes' })).collapsed).toBe(
      false,
    );
    expect(parseChatSettings(JSON.stringify({ version: 1, fontSize: 'large' }))).toEqual({
      ...DEFAULT_CHAT_SETTINGS,
      fontSize: 'large',
      collapsed: false,
    });
  });

  it('has a choice for fingers only when one was made (M6.7)', () => {
    expect(parseChatSettings(JSON.stringify({ version: 1, collapsed: true }))).not.toHaveProperty(
      'collapsedTouch',
    );
    const chosen = parseChatSettings(JSON.stringify({ version: 1, collapsedTouch: false }));
    expect(chosen).toEqual({ ...DEFAULT_CHAT_SETTINGS, collapsedTouch: false });
    expect(parseChatSettings(JSON.stringify({ collapsedTouch: 'no' }))).toEqual(
      DEFAULT_CHAT_SETTINGS,
    );
  });

  it('persists `collapsed` under the same key', () => {
    const storage = memoryStorage();
    const store = createChatSettingsStore({ storage });
    store.update({ collapsed: true });
    const stored = JSON.parse(storage.data.get(CHAT_SETTINGS_STORAGE_KEY) ?? '{}') as {
      collapsed?: unknown;
    };
    expect(stored.collapsed).toBe(true);
    expect(createChatSettingsStore({ storage }).get().collapsed).toBe(true);
  });
});

describe('createChatSettingsStore', () => {
  it('loads, updates, persists and notifies on change only', () => {
    const storage = memoryStorage(JSON.stringify({ version: 1, fontSize: 'small' }));
    const store = createChatSettingsStore({ storage });
    expect(store.get().fontSize).toBe('small');
    const listener = vi.fn();
    store.subscribe(listener);
    store.update({ bubbles: false });
    expect(store.get()).toEqual({ ...DEFAULT_CHAT_SETTINGS, fontSize: 'small', bubbles: false });
    expect(JSON.parse(storage.data.get(CHAT_SETTINGS_STORAGE_KEY) ?? '{}')).toEqual(store.get());
    expect(listener).toHaveBeenCalledTimes(1);
    store.update({ bubbles: false });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(Object.isFrozen(store.get())).toBe(true);
  });

  it('rejects invalid values and keeps the old ones', () => {
    const store = createChatSettingsStore({ storage: null });
    expect(() => store.set({ ...DEFAULT_CHAT_SETTINGS, fontSize: 'huge' as never })).toThrow();
    expect(store.get()).toEqual(DEFAULT_CHAT_SETTINGS);
  });

  it('falls back to memory when the storage throws', () => {
    const storage: ChatSettingsStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    const store = createChatSettingsStore({ storage });
    expect(store.get()).toEqual(DEFAULT_CHAT_SETTINGS);
    store.update({ channel: 'zone' });
    expect(store.get().channel).toBe('zone');
  });

  it('unsubscribes', () => {
    const store = createChatSettingsStore({ storage: null });
    const listener = vi.fn();
    const off = store.subscribe(listener);
    off();
    store.update({ fontSize: 'large' });
    expect(listener).not.toHaveBeenCalled();
  });
});
