/**
 * M4.16 (ADR 0056 §1, docs/milestones/M4.16.md §9): the sections of the account as they lie in the records
 * of the game's stores. Reading always goes through the storage; writing the sections of the account goes
 * through their stores, so the game follows at once. The parts of a character are read when a
 * world is built.
 *
 * A new field or a new key action inside a section needs a higher number in `SECTION_FORMATS`: an older
 * client then leaves the record alone instead of storing it back without the field.
 */
import {
  ACCOUNT_SETTINGS_SECTIONS,
  CHARACTER_SETTINGS_SECTIONS,
  isCharacterSection,
  type AccountSettingsSection,
  type CharacterSettingsSection,
  type SettingsSectionName,
} from '@ronnage/protocol';
import { mergeFogData } from '@ronnage/shared';
import type { ZodType } from 'zod';
import {
  CHAT_SETTINGS_STORAGE_KEY,
  CHAT_SETTINGS_VERSION,
  ChatSettingsSchema,
  DEFAULT_CHAT_SETTINGS,
  parseChatSettings,
  type ChatSettingsStore,
} from '../chat/chat-settings';
import { parseTracking, trackingKey } from '../quests/quest-tracking';
import {
  AUDIO_CHANNELS,
  AudioChannelSettingsSchema,
  CameraSettingsSchema,
  ControlsSettingsSchema,
  InterfaceSettingsSchema,
  SETTINGS_STORAGE_KEY,
  type ClientSettings,
} from '../settings/settings-schema';
import {
  bindingsFrom,
  deepEqual,
  parseStoredSettings,
  type SettingsStore,
} from '../settings/settings-store';
import { parseThumb, thumbKey } from '../skills/thumb-store';
import { FOG_STORAGE_PREFIX } from '../ui/nav/nav-storage';
import {
  TUTORIAL_PREFIX,
  TUTORIAL_RESTART_ALL_KEY,
  parseProgress,
  serializeProgress,
  tutorialStorageKey,
} from '../ui/tutorial/tutorial-storage';
import type { SectionCodec, SectionKey, SyncedSectionName } from './contracts';
import { storageKeys } from './synced-storage';

export type SectionData = Record<string, unknown>;

export const ACCOUNT_SECTIONS = Object.keys(
  ACCOUNT_SETTINGS_SECTIONS,
) as readonly AccountSettingsSection[];
type CharacterSection = Exclude<CharacterSettingsSection, 'pins'>;
export const CHARACTER_SECTIONS = Object.keys(CHARACTER_SETTINGS_SECTIONS).filter(
  (name): name is CharacterSection => name !== 'pins',
);

/** The fields of `interface` in `view` and in `display`; the rest of it stays on the device. */
const VIEW_FIELDS = [
  'showStatus',
  'showCompass',
  'showMinimap',
  'minimapRotate',
  'minimapZoom',
  'hideHead',
  'passingWords',
  'companionWords',
] as const;
const DISPLAY_FIELDS = ['uiScale', 'monitor'] as const;

/** Sections of the account kept in the record of the settings. */
const SETTINGS_SECTIONS = ['controls', 'camera', 'view', 'audio', 'display'] as const;
type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/**
 * Sections that stayed on the device before the account took them. A browser from that time holds their
 * values without `SectionMeta`: they are nobody's yet, so the next player to sign in keeps them.
 */
export const LATE_SECTIONS: ReadonlySet<string> = new Set<SettingsSection>(['audio', 'display']);

export interface SectionStores {
  storage: Storage;
  settings: Pick<SettingsStore, 'get' | 'set' | 'reread'>;
  chat: Pick<ChatSettingsStore, 'get' | 'set' | 'reread'>;
  /** `version` of the guide in this build; null = none. */
  tutorialVersion: number | null;
}

// --- names ----------------------------------------------------------------------------------------

export function sectionKey(section: SettingsSectionName, characterId?: string): SectionKey {
  return characterId === undefined ? section : `${section}:${characterId}`;
}

/** Null for the name of a section this client does not know. */
export function parseSectionKey(
  key: SectionKey,
): { section: SyncedSectionName; characterId?: string } | null {
  const [name = '', characterId] = key.split(':');
  if (characterId !== undefined) {
    const section = CHARACTER_SECTIONS.find((known) => known === name);
    return section ? { section, characterId } : null;
  }
  return Object.hasOwn(ACCOUNT_SETTINGS_SECTIONS, name)
    ? { section: name as AccountSettingsSection }
    : null;
}

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
/** `<prefix>.<character id>` and what follows (the zone of a fog). */
const CHARACTER_RECORD = new RegExp(`^(.+)\\.(${UUID})(?:\\.(.+))?$`, 'i');
const RECORD_SECTIONS: Readonly<Record<string, CharacterSection>> = {
  [TUTORIAL_PREFIX]: 'tutorial',
  [trackingKey('').slice(0, -1)]: 'tracking',
  [thumbKey('').slice(0, -1)]: 'thumb',
  [FOG_STORAGE_PREFIX]: 'fog',
};

function characterRecord(
  key: string,
): { section: CharacterSection; characterId: string; zoneId: string | undefined } | null {
  const [, prefix = '', characterId = '', zoneId] = CHARACTER_RECORD.exec(key) ?? [];
  if (!Object.hasOwn(RECORD_SECTIONS, prefix)) return null;
  const section = RECORD_SECTIONS[prefix] as CharacterSection;
  return { section, characterId, zoneId };
}

// --- comparing ------------------------------------------------------------------------------------

const isRecord = (value: unknown): value is SectionData =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `keysNotice` is a note of the migration on this device, not a choice of the player. */
export function sameData(section: string, a: unknown, b: unknown): boolean {
  if (section !== 'controls' || !isRecord(a) || !isRecord(b)) return deepEqual(a, b);
  return deepEqual({ ...a, keysNotice: null }, { ...b, keysNotice: null });
}

function settingsSection(name: SettingsSection, settings: ClientSettings): SectionData {
  if (name !== 'view' && name !== 'display') return { ...settings[name] };
  const fields = name === 'view' ? VIEW_FIELDS : DISPLAY_FIELDS;
  return Object.fromEntries(fields.map((field) => [field, settings.interface[field]]));
}

function chatData(raw: string | null): SectionData {
  // How the chat stands under fingers belongs to the device.
  const { version: _version, collapsedTouch: _touch, ...data } = parseChatSettings(raw);
  return data;
}

/** Records of a browser that hold sections of the account (the other ones carry a character id). */
export const ACCOUNT_RECORDS: readonly string[] = [SETTINGS_STORAGE_KEY, CHAT_SETTINGS_STORAGE_KEY];

/** A section of the account as the text of its record has it. */
export function accountSectionIn(section: AccountSettingsSection, raw: string | null): SectionData {
  return section === 'chat' ? chatData(raw) : settingsSection(section, parseStoredSettings(raw));
}

/** What a section of the account holds when nobody has changed anything. */
export function defaultData(section: AccountSettingsSection): SectionData {
  return accountSectionIn(section, null);
}

/** Nothing worth storing: the defaults, no record, no zone. */
export function isDefaultData(section: SyncedSectionName, data: SectionData | null): boolean {
  if (data === null) return true;
  switch (section) {
    case 'tutorial':
      return Object.keys(data).length === 0;
    case 'tracking':
      return !Array.isArray(data.tracked) || data.tracked.length === 0;
    case 'thumb':
      return !isRecord(data.by) || Object.keys(data.by).length === 0;
    case 'fog':
      return !isRecord(data.zones) || Object.keys(data.zones).length === 0;
    default:
      return sameData(section, data, defaultData(section));
  }
}

/** The server refuses a section over its limit, and with it the whole request. */
export function fitsLimit(section: SyncedSectionName, bytes: number): boolean {
  return (
    bytes <=
    (isCharacterSection(section)
      ? CHARACTER_SETTINGS_SECTIONS[section]
      : ACCOUNT_SETTINGS_SECTIONS[section])
  );
}

/** Sections that a write to `key` changes: the graphics quality changes none. */
export function changedSections(
  key: string,
  before: string | null,
  after: string | null,
): SectionKey[] {
  if (before === after) return [];
  if (key === SETTINGS_STORAGE_KEY) {
    const [old, next] = [parseStoredSettings(before), parseStoredSettings(after)];
    return SETTINGS_SECTIONS.filter(
      (name) => !sameData(name, settingsSection(name, old), settingsSection(name, next)),
    );
  }
  if (key === CHAT_SETTINGS_STORAGE_KEY) {
    return deepEqual(chatData(before), chatData(after)) ? [] : ['chat'];
  }
  const record = characterRecord(key);
  return record ? [sectionKey(record.section, record.characterId)] : [];
}

// --- codecs ---------------------------------------------------------------------------------------

function parseJson(raw: string | null): SectionData | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

/** `base` with every field of `data` its schema accepts. */
function overlay<T extends object>(
  shape: Readonly<Record<string, ZodType>>,
  fields: readonly string[],
  data: SectionData,
  base: T,
): T {
  const next = { ...base } as SectionData;
  for (const field of fields) {
    const parsed = shape[field]?.safeParse(data[field]);
    if (parsed?.success) next[field] = parsed.data;
  }
  return next as unknown as T;
}

const settingsCodec = (stores: SectionStores, name: SettingsSection): SectionCodec => ({
  read: () =>
    settingsSection(name, parseStoredSettings(stores.storage.getItem(SETTINGS_STORAGE_KEY))),
  write(data) {
    const current = stores.settings.get();
    if (name === 'camera') {
      const { shape } = CameraSettingsSchema;
      const camera = overlay(shape, Object.keys(shape), data, current.camera);
      stores.settings.set({ ...current, camera });
    } else if (name === 'view' || name === 'display') {
      const fields = name === 'view' ? VIEW_FIELDS : DISPLAY_FIELDS;
      const next = overlay(InterfaceSettingsSchema.shape, fields, data, current.interface);
      stores.settings.set({ ...current, interface: next });
    } else if (name === 'audio') {
      const { shape } = AudioChannelSettingsSchema;
      const audio = { ...current.audio };
      for (const channel of AUDIO_CHANNELS) {
        const stored = data[channel];
        if (!isRecord(stored)) continue;
        audio[channel] = overlay(shape, Object.keys(shape), stored, audio[channel]);
      }
      stores.settings.set({ ...current, audio });
    } else {
      const fields = ['alwaysRun', 'clickAttack', 'autoLoot', 'nextAttacker'];
      const controls = overlay(ControlsSettingsSchema.shape, fields, data, current.controls);
      stores.settings.set({
        ...current,
        controls: {
          ...controls,
          bindings: bindingsFrom(data.bindings, current.controls.bindings),
          // Told on another device already, or nothing to tell here.
          keysNotice:
            Array.isArray(data.keysNotice) && data.keysNotice.length === 0
              ? []
              : current.controls.keysNotice,
        },
      });
    }
  },
});

const chatCodec = ({ storage, chat }: SectionStores): SectionCodec => ({
  read: () => chatData(storage.getItem(CHAT_SETTINGS_STORAGE_KEY)),
  write(data) {
    const { shape } = ChatSettingsSchema;
    const fields = Object.keys(DEFAULT_CHAT_SETTINGS).filter((field) => field !== 'version');
    chat.set({ ...overlay(shape, fields, data, chat.get()), version: CHAT_SETTINGS_VERSION });
  },
});

/** One record of a character; `{}` = it was forgotten (`forgetProgress`). */
function recordCodec(
  storage: Storage,
  key: string,
  /** The record as the store would write it, null = broken. */
  normalize: (data: SectionData) => string | null,
  absent: () => SectionData | null = () => null,
): SectionCodec {
  return {
    read: () => parseJson(storage.getItem(key)) ?? absent(),
    write(data) {
      if (Object.keys(data).length === 0) storage.removeItem(key);
      else {
        const record = normalize(data);
        if (record !== null) storage.setItem(key, record);
      }
    },
  };
}

function tutorialCodec({ storage, tutorialVersion }: SectionStores, id: string): SectionCodec {
  return recordCodec(
    storage,
    tutorialStorageKey(id),
    (data) => {
      const { version } = data;
      if (typeof version !== 'number') return null;
      const progress = parseProgress(JSON.stringify(data), version);
      return progress && serializeProgress(progress);
    },
    // „Spustit průvodce znovu“ for every character waits for the next entry; other devices get it too.
    () =>
      tutorialVersion !== null && storage.getItem(TUTORIAL_RESTART_ALL_KEY) !== null
        ? { version: tutorialVersion, done: [], dismissed: false, restarted: true }
        : null,
  );
}

const trackingCodec = ({ storage }: SectionStores, id: string): SectionCodec =>
  recordCodec(storage, trackingKey(id), (data) => {
    const raw = JSON.stringify(data);
    return parseTracking(raw) && raw;
  });

const thumbCodec = ({ storage }: SectionStores, id: string): SectionCodec =>
  recordCodec(storage, thumbKey(id), (data) => {
    const raw = JSON.stringify(data);
    return parseThumb(raw) && raw;
  });

function fogCodec({ storage }: SectionStores, characterId: string): SectionCodec {
  const recordKey = (zoneId: string) => `${FOG_STORAGE_PREFIX}.${characterId}.${zoneId}`;
  const zoneIds = () =>
    storageKeys(storage).flatMap((key) => {
      const record = characterRecord(key);
      return record?.section === 'fog' && record.characterId === characterId && record.zoneId
        ? [record.zoneId]
        : [];
    });
  return {
    read() {
      const zones = Object.fromEntries(
        zoneIds()
          .sort()
          .flatMap((id) => {
            const value = parseJson(storage.getItem(recordKey(id)));
            return value ? [[id, value]] : [];
          }),
      );
      return { ...mergeFogData({ zones }, null) };
    },
    write(data) {
      if (!isRecord(data.zones)) return;
      for (const [id, zone] of Object.entries(mergeFogData(data, null).zones)) {
        storage.setItem(recordKey(id), JSON.stringify(zone));
      }
    },
  };
}

export function sectionCodec(stores: SectionStores, key: SectionKey): SectionCodec | null {
  const parsed = parseSectionKey(key);
  if (!parsed) return null;
  const { section, characterId = '' } = parsed;
  switch (section) {
    case 'chat':
      return chatCodec(stores);
    case 'tutorial':
      return tutorialCodec(stores, characterId);
    case 'tracking':
      return trackingCodec(stores, characterId);
    case 'thumb':
      return thumbCodec(stores, characterId);
    case 'fog':
      return fogCodec(stores, characterId);
    default:
      return settingsCodec(stores, section);
  }
}

/** Removes every record of a character that does not exist any more. */
export function forgetCharacter(storage: Storage, characterId: string): void {
  for (const key of storageKeys(storage)) {
    if (characterRecord(key)?.characterId === characterId) storage.removeItem(key);
  }
}
