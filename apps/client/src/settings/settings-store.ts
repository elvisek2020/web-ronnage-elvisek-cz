/**
 * Settings store (M4.4 §4.2, ADR 0013): loads `ClientSettings` from storage (salvage of valid
 * fields, defaults for the rest, the result validated with Zod), keeps them in memory as deep-frozen snapshots, persists every
 * change and notifies subscribers so changes apply at once. Storage failures (private mode, quota,
 * disabled storage) fall back to memory only.
 *
 * M4.6 (settings v3, docs/milestones/M4.6.md §7.7): a stored record older than v3 gets its key
 * bindings migrated (`migrateBindingsToV3`): `stop` still on its v2 default S moves to X (S walks
 * backwards now), the new `move_*` actions get their default keys unless another stored slot
 * already uses that key (then the slot stays empty). The store tells the app once
 * (`migration.stopMoved`) so it can show `ui.steer.stop_moved`.
 *
 * M4.8 (settings v4, docs/milestones/M4.8.md §7.3): `controls.clickAttack` defaults to `instant`;
 * the new `sit` action gets V unless another stored action already uses V (`migrateBindingsToV4`,
 * after the v3 migration for v1/v2 records). No notice: the key is listed in the controls.
 *
 * M4.8.1 (still settings v4, the action is additive): a stored record with bindings but without
 * `chat_toggle` gets H only when no other stored action uses H (`migrateChatToggleBinding`).
 * M5 adds `pickup` (G) and `inventory` (I) the same way (`ADDITIVE_ACTIONS`), M6.1 `quest_journal`
 * (J).
 *
 * Settings v5 (M5 + M7, one bump, docs/milestones/M7.md §9.3 and §15): besides the M5 additive
 * actions above, the M7 actions `hotbar_1`…`hotbar_5`, `target_attacker` and `skill_book` get
 * their default keys (1–5, T, K) only when no other stored action uses them
 * (`migrateBindingsToV5`, after the older migrations and the additive actions). No notice.
 *
 * Settings v6 (M4.9, docs/milestones/M4.9.md §5.5): the 10-slot action bar adds `hotbar_6`…
 * `hotbar_10` (6–9, 0); each gets its default key only when no other stored action uses it
 * (`migrateBindingsToV6`, after every older step, so a v4 record runs v5 and then v6). A stored
 * entry, even an empty one, is a deliberate choice and is kept. No notice: the keys are listed in
 * the controls (Nastavení → Ovládání).
 * The same v6 also carries M4.10 (docs/milestones/M4.10.md §8.6): `migrateM410ToV6` (its own step,
 * after M4.9's) gives `controls.autoLoot` its default (on) when the record has none and `admin_menu`
 * F10 only when no other stored action uses it. No notice.
 *
 * M4.18 (no new version): `giveAttackItsKey` puts the attack on E for players who still have the keys of the first
 * v7 release, where it had none.
 *
 * Settings v7 (M4.16, docs/milestones/M4.16.md §2.2): `migrateBindingsToV7` moves the four changed
 * defaults of an older record that the player never touched, `alwaysRun` still off (the old default)
 * turns on, and `controls.keysNotice` asks the app for one quiet notice. `interface.monitor` starts on
 * only for those who had switched the FPS counter on: the response was shown by default, so it says
 * nothing about what the player wants.
 *
 * Settings v8 (R2.1, docs/milestones/R2.md §6.3): `migrateBindingsToV8` gives the new action `hotbar_page` Shift, each of the
 * two only when no other action uses it: who runs or walks with Shift keeps it, the switch on the bar works without a key.
 * No notice.
 */
import {
  CAMERA_SENSITIVITY_MAX,
  CAMERA_SENSITIVITY_MIN,
  CAMERA_SENSITIVITY_STEP,
  ClientSettingsSchema,
  DEFAULT_SETTINGS,
  QUALITY_PRESETS,
  SETTINGS_STORAGE_KEY,
  SETTINGS_VERSION,
  VOLUME_MAX,
  VOLUME_MIN,
  type AudioChannel,
  type AudioChannelSettings,
  type AudioSettings,
  type CameraSettings,
  type ClientSettings,
  type ControlsSettings,
  type GraphicsSettings,
  type InterfaceSettings,
  type QualityPreset,
  MINIMAP_ZOOM_RADII_M,
  UI_SCALE_MAX,
  UI_SCALE_MIN,
  UI_SCALE_STEP,
} from './settings-schema';
import {
  isBindableCode,
  KEY_ACTION_IDS,
  KEYS_NOTICE_CHANGES,
  keyActionDef,
  m416Defaults,
  M410_KEY_ACTIONS,
  MOVED_KEY_ACTIONS,
  PRE_M416_DEFAULTS,
  V5_KEY_ACTIONS,
  V6_KEY_ACTIONS,
  type KeyActionId,
  type KeyBindings,
  type KeySlots,
  type KeysNoticeChange,
  type MovedKeyAction,
} from '../input/keymap';

/** The subset of `Storage` the store uses (tests pass a Map-backed fake). */
export type SettingsStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** Which storage operation failed (each kind is logged once per store). */
export type StorageFailureKind = 'read' | 'write';

export interface SettingsStoreOptions {
  /** `window.localStorage`, or null when it is unavailable (memory only). */
  storage: SettingsStorage | null;
  /** Defaults to `SETTINGS_STORAGE_KEY`. */
  key?: string;
  /** Quality of a device nobody has chosen one on (`firstQuality` in quality.ts); a stored choice always wins. */
  firstQuality?: QualityPreset;
  /**
   * Debug log for storage failures, called at most once per kind. Defaults to `console.debug`
   * (tests pass a spy).
   */
  log?: (message: string, kind: StorageFailureKind, error: unknown) => void;
}

export interface SettingsStore {
  /** Current settings (a frozen snapshot; never mutate it). */
  get(): ClientSettings;
  /**
   * The settings as loaded at page start (the renderer was created with them): the settings
   * panel compares the quality with it to show the antialias reload note (`needsReload`).
   */
  readonly loaded: ClientSettings;
  /**
   * Replaces the settings (validated with `ClientSettingsSchema`; invalid input throws and keeps
   * the old value), persists them and notifies subscribers when something changed. M4.16: only what
   * differs from `get()` is a change; the rest comes from the stored record, so a page that has not
   * heard about another tab yet does not put its old values back.
   */
  set(next: ClientSettings): void;
  /**
   * M4.16: reads the stored record again (another tab wrote it) and notifies subscribers when
   * something changed; never writes. A missing, broken or newer record changes nothing.
   */
  reread(): void;
  /** Back to `DEFAULT_SETTINGS` with the `firstQuality` of the device (persisted, subscribers notified). */
  reset(): void;
  /** Called after every change (not immediately on subscribe). Returns an unsubscribe function. */
  subscribe(listener: (settings: ClientSettings) => void): () => void;
  /** M4.6: what the load migrated (the app shows a one-time notice for `stopMoved`). */
  readonly migration: SettingsMigration;
}

/** M4.6: result of migrating an older stored record at load. */
export interface SettingsMigration {
  /** `stop` was on its v2 default S and now is on X. */
  stopMoved: boolean;
  /** M4.16: the record was older than v7 (it is stored again at once, so the move happens once). */
  toV7: boolean;
}

// --- parsing / salvage --------------------------------------------------------------------------

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Volume as a whole percent in 0..100 (rounded, clamped). */
export function normalizeVolume(value: number): number {
  return clamp(Math.round(value), VOLUME_MIN, VOLUME_MAX);
}

/** Camera sensitivity clamped to its range and snapped to `CAMERA_SENSITIVITY_STEP`. */
export function normalizeSensitivity(value: number): number {
  const steps = Math.round(value / CAMERA_SENSITIVITY_STEP);
  // Strip binary noise (7 × 0.05 = 0.35000000000000003).
  const snapped = Math.round(steps * CAMERA_SENSITIVITY_STEP * 1e6) / 1e6;
  return clamp(snapped, CAMERA_SENSITIVITY_MIN, CAMERA_SENSITIVITY_MAX);
}

function salvageBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function salvageChannel(value: unknown, fallback: AudioChannelSettings): AudioChannelSettings {
  if (!isRecord(value)) return { ...fallback };
  return {
    volume: isFiniteNumber(value.volume) ? normalizeVolume(value.volume) : fallback.volume,
    muted: salvageBoolean(value.muted, fallback.muted),
  };
}

function salvageAudio(value: unknown): AudioSettings {
  const source = isRecord(value) ? value : {};
  const channel = (id: AudioChannel) => salvageChannel(source[id], DEFAULT_SETTINGS.audio[id]);
  return {
    master: channel('master'),
    music: channel('music'),
    sfx: channel('sfx'),
    ui: channel('ui'),
    ambient: channel('ambient'),
    voice: channel('voice'),
  };
}

function isQualityPreset(value: unknown): value is QualityPreset {
  return typeof value === 'string' && (QUALITY_PRESETS as readonly string[]).includes(value);
}

function salvageGraphics(value: unknown, firstQuality: QualityPreset): GraphicsSettings {
  const source = isRecord(value) ? value : {};
  return {
    quality: isQualityPreset(source.quality) ? source.quality : firstQuality,
    saveBattery: salvageBoolean(source.saveBattery, DEFAULT_SETTINGS.graphics.saveBattery),
  };
}

function salvageCamera(value: unknown): CameraSettings {
  const fallback = DEFAULT_SETTINGS.camera;
  const source = isRecord(value) ? value : {};
  return {
    sensitivity: isFiniteNumber(source.sensitivity)
      ? normalizeSensitivity(source.sensitivity)
      : fallback.sensitivity,
    invert: salvageBoolean(source.invert, fallback.invert),
    // M4.6 (settings v3): absent in v1/v2 records -> default (on).
    autoFollow: salvageBoolean(source.autoFollow, fallback.autoFollow),
  };
}

/** M4.5: UI scale clamped to its range and snapped to `UI_SCALE_STEP`. */
export function normalizeUiScale(value: number): number {
  const steps = Math.round(value / UI_SCALE_STEP);
  const snapped = Math.round(steps * UI_SCALE_STEP * 1e6) / 1e6;
  return clamp(snapped, UI_SCALE_MIN, UI_SCALE_MAX);
}

function salvageSlot(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === 'string' && isBindableCode(value) ? value : undefined;
}

/**
 * M4.5: per action, a stored `[primary, secondary]` pair whose slots are all valid (bindable code
 * or null) is kept; anything else falls back to that action's defaults. Unknown actions are
 * dropped. Conflicts are kept (the rebinding UI shows them).
 */
function salvageControls(value: unknown, fromVersion: number): SalvagedControls {
  const fallback = DEFAULT_SETTINGS.controls;
  const source = isRecord(value) ? value : {};
  const stored = isRecord(source.bindings) ? source.bindings : {};
  const bindings = {} as Record<KeyActionId, KeySlots>;
  for (const id of KEY_ACTION_IDS) {
    const pair = stored[id];
    const first = Array.isArray(pair) && pair.length === 2 ? salvageSlot(pair[0]) : undefined;
    const second = Array.isArray(pair) && pair.length === 2 ? salvageSlot(pair[1]) : undefined;
    // M4.16: a record from before v7 lived with the old defaults; `migrateBindingsToV7` moves them.
    const defaults = fromVersion < 7 ? preV7Defaults(id) : fallback.bindings[id];
    bindings[id] =
      first === undefined || second === undefined ? [defaults[0], defaults[1]] : [first, second];
  }
  let stopMoved = false;
  // M4.8: `sit` did not exist before v4: start it empty so the v3 migration below never counts
  // its default V as taken; `migrateBindingsToV4` gives it V afterwards when V is free.
  const migrateV4 = fromVersion < 4 && isRecord(source.bindings);
  if (migrateV4 && !Object.hasOwn(stored, 'sit')) bindings.sit = [null, null];
  // M4.8.1 / M5: the same for the additive actions (`chat_toggle` H, `pickup` G, `inventory` I) in
  // any stored record that had bindings without them.
  const additive = isRecord(source.bindings)
    ? ADDITIVE_ACTIONS.filter((id) => !Object.hasOwn(stored, id))
    : [];
  for (const id of additive) bindings[id] = [null, null];
  // M7: the v5 actions start empty too (so no older migration counts their defaults as taken).
  const migrateV5 = isRecord(source.bindings)
    ? V5_KEY_ACTIONS.filter((id) => !Object.hasOwn(stored, id))
    : [];
  for (const id of migrateV5) bindings[id] = [null, null];
  // M4.9: the v6 actions (hotbar 6–10) likewise.
  const migrateV6 = isRecord(source.bindings)
    ? V6_KEY_ACTIONS.filter((id) => !Object.hasOwn(stored, id))
    : [];
  for (const id of migrateV6) bindings[id] = [null, null];
  // M4.10: the v6 actions start empty too (assigned by `migrateM410ToV6` below).
  const migrateM410 = isRecord(source.bindings)
    ? M410_KEY_ACTIONS.filter((id) => !Object.hasOwn(stored, id))
    : [];
  for (const id of migrateM410) bindings[id] = [null, null];
  // R2.1: the v8 action too (assigned by `migrateBindingsToV8` at the end).
  if (!Object.hasOwn(stored, 'hotbar_page')) bindings.hotbar_page = [null, null];
  // M4.6: only a stored record that had bindings needs the v3 key migration (a v1 record without
  // `controls` already got the v3 defaults above).
  if (fromVersion < 3 && isRecord(source.bindings)) {
    stopMoved = migrateBindingsToV3(bindings, stored);
  }
  if (migrateV4) migrateBindingsToV4(bindings, stored);
  for (const id of additive) assignNewActionDefaults(bindings, stored, id);
  if (migrateV5.length > 0) migrateBindingsToV5(bindings, stored);
  if (migrateV6.length > 0) migrateBindingsToV6(bindings, stored);
  // M4.10 (settings v6): always last, so every older action keeps its keys.
  const m410 = migrateM410ToV6(bindings, stored, source);
  let alwaysRun = salvageBoolean(source.alwaysRun, fallback.alwaysRun);
  let keysNotice: KeysNoticeChange[] = KEYS_NOTICE_CHANGES.filter(
    (change) => Array.isArray(source.keysNotice) && source.keysNotice.includes(change),
  );
  // M4.16 (settings v7): after every older step.
  if (fromVersion < 7) {
    const v7 = migrateBindingsToV7(bindings, source.alwaysRun === true);
    keysNotice = v7.alwaysRunBefore ? v7.moved : [...v7.moved, 'always_run'];
    alwaysRun = true;
  }
  if (giveAttackItsKey(bindings)) {
    if (!keysNotice.includes('attack')) keysNotice.push('attack_key');
    keysNotice.push('camera');
  }
  // R2.1 (settings v8): last, v7 may have taken Shift from the running.
  migrateBindingsToV8(bindings, stored);
  return {
    controls: {
      bindings,
      alwaysRun,
      // M4.8 (settings v4): absent in older records -> default (instant).
      clickAttack:
        source.clickAttack === 'instant' || source.clickAttack === 'second_click'
          ? source.clickAttack
          : fallback.clickAttack,
      autoLoot: m410.autoLoot,
      nextAttacker: salvageBoolean(source.nextAttacker, fallback.nextAttacker),
      keysNotice,
    },
    stopMoved,
  };
}

/**
 * M4.16 (ADR 0056): key bindings that came from the account over `current`: every valid entry is taken; an
 * action the record does not know (written before it existed) gets its default keys that are free. A
 * record without a single valid entry changes nothing.
 */
export function bindingsFrom(value: unknown, current: KeyBindings): KeyBindings {
  if (!isRecord(value)) return current;
  const bindings = {} as Record<KeyActionId, KeySlots>;
  const known: Record<string, true> = {};
  for (const id of KEY_ACTION_IDS) {
    const pair = Object.hasOwn(value, id) ? value[id] : null;
    const slots = Array.isArray(pair) && pair.length === 2 ? pair.map(salvageSlot) : [];
    const [first, second] = slots;
    const valid = first !== undefined && second !== undefined;
    bindings[id] = valid ? [first, second] : [null, null];
    if (valid) known[id] = true;
  }
  if (Object.keys(known).length === 0) return current;
  for (const id of KEY_ACTION_IDS) {
    if (known[id]) continue;
    bindings[id] = keyActionDef(id).defaults.map((code) =>
      KEY_ACTION_IDS.some((other) => bindings[other].includes(code)) ? null : code,
    ) as KeySlots;
  }
  giveAttackItsKey(bindings);
  return bindings;
}

interface SalvagedControls {
  controls: ControlsSettings;
  stopMoved: boolean;
}

/**
 * Additive actions (M4.8.1 `chat_toggle` within v4, M5 `pickup` and `inventory` shipped with the
 * v5 bump shared with M7): a stored record without them gets each default key only when it is
 * free, whatever its version.
 */
const ADDITIVE_ACTIONS: readonly KeyActionId[] = [
  'chat_toggle',
  'pickup',
  'inventory',
  'quest_journal', // M6.1: J
  'party', // D1: P
];

/** The M4.6 movement actions that did not exist before settings v3. */
const V3_MOVE_ACTIONS: readonly KeyActionId[] = [
  'move_forward',
  'move_back',
  'move_left',
  'move_right',
];
/** `stop` default of settings v2 (M4.5). */
const V2_STOP_DEFAULT: KeySlots = ['KeyS', null];
/** Camera rotation defaults of settings v2: v3 adds ←/→ as their secondary keys. */
const V2_CAMERA_DEFAULTS: ReadonlyArray<[KeyActionId, string]> = [
  ['camera_left', 'KeyQ'],
  ['camera_right', 'KeyE'],
];

/**
 * M4.6 settings v2 → v3 key migration, in place on the salvaged `bindings` (`stored` = the raw
 * stored bindings object): `stop` still on its v2 default `['KeyS', null]` moves to `['KeyX', null]`
 * (empty when X is used by another action); a custom `stop` is kept. Each `move_*` action gets its
 * default key unless another action's slot (stored, or migrated before it) already uses that key;
 * then the slot stays empty (no conflict is created). `camera_left/right` still on their v2
 * defaults (Q/E, no secondary key) get the new secondary keys ←/→ when those are free. Returns true
 * when `stop` moved to X.
 */
export function migrateBindingsToV3(
  bindings: Record<KeyActionId, KeySlots>,
  stored: Readonly<Record<string, unknown>>,
): boolean {
  const used = (code: string, except: readonly KeyActionId[]) =>
    KEY_ACTION_IDS.some((id) => !except.includes(id) && bindings[id].some((slot) => slot === code));
  // The new actions are not part of the stored record: start from empty slots.
  for (const id of V3_MOVE_ACTIONS) {
    if (!Object.hasOwn(stored, id)) bindings[id] = [null, null];
  }
  let stopMoved = false;
  const stop = bindings.stop;
  if (stop[0] === V2_STOP_DEFAULT[0] && stop[1] === V2_STOP_DEFAULT[1]) {
    const x = keyActionDef('stop').defaults[0];
    stopMoved = x !== null && !used(x, ['stop']);
    bindings.stop = stopMoved ? [x, null] : [null, null];
  }
  for (const id of V3_MOVE_ACTIONS) {
    if (Object.hasOwn(stored, id)) continue;
    const def = keyActionDef(id).defaults;
    const slots: KeySlots = [null, null];
    def.forEach((code, index) => {
      if (code !== null && !used(code, [id])) slots[index] = code;
    });
    bindings[id] = slots;
  }
  for (const [id, primary] of V2_CAMERA_DEFAULTS) {
    const secondary = keyActionDef(id).defaults[1];
    const slots = bindings[id];
    if (slots[0] !== primary || slots[1] !== null || secondary === null) continue;
    if (!used(secondary, [id])) bindings[id] = [primary, secondary];
  }
  return stopMoved;
}

/**
 * M4.8 settings v3 → v4 key migration, in place on the salvaged `bindings` (`stored` = the raw
 * stored bindings object): the new `sit` action gets its default key (V) unless the stored record
 * already has a `sit` entry or another action already uses that key (then the slot stays empty, so
 * no conflict is created). Runs after the v3 migration for v1/v2 records. Returns true when `sit`
 * got its default key.
 */
export function migrateBindingsToV4(
  bindings: Record<KeyActionId, KeySlots>,
  stored: Readonly<Record<string, unknown>>,
): boolean {
  return assignNewActionDefaults(bindings, stored, 'sit');
}

/**
 * M4.8.1 key migration of the additive `chat_toggle` action (settings stay v4), in place like
 * `migrateBindingsToV4`: a stored record without a `chat_toggle` entry gets its default key (H)
 * only when no other action already uses it, so an older H binding never turns into a conflict.
 * Returns true when `chat_toggle` got its default key.
 */
export function migrateChatToggleBinding(
  bindings: Record<KeyActionId, KeySlots>,
  stored: Readonly<Record<string, unknown>>,
): boolean {
  return assignNewActionDefaults(bindings, stored, 'chat_toggle');
}

/**
 * M7 settings v4 → v5 key migration, in place like `migrateBindingsToV4`: each of
 * `V5_KEY_ACTIONS` (hotbar 1–5, T, K) without a stored entry gets its default key only when no
 * other action already uses it (registry order decides between the new actions themselves).
 * Returns the actions that got their default key.
 */
export function migrateBindingsToV5(
  bindings: Record<KeyActionId, KeySlots>,
  stored: Readonly<Record<string, unknown>>,
): KeyActionId[] {
  return V5_KEY_ACTIONS.filter((id) => assignNewActionDefaults(bindings, stored, id));
}

/**
 * M4.9 settings v5 → v6 key migration (docs/milestones/M4.9.md §5.5), like `migrateBindingsToV5`:
 * each of `V6_KEY_ACTIONS` (hotbar 6–10 on 6–9, 0) without a stored entry gets its default key only
 * when no other action already uses it. Returns the actions that got their default key.
 */
export function migrateBindingsToV6(
  bindings: Record<KeyActionId, KeySlots>,
  stored: Readonly<Record<string, unknown>>,
): KeyActionId[] {
  return V6_KEY_ACTIONS.filter((id) => assignNewActionDefaults(bindings, stored, id));
}

/**
 * M4.10 settings v5 → v6 step (docs/milestones/M4.10.md §8.6), in place on the salvaged
 * `bindings` like `migrateBindingsToV5`: `admin_menu` without a stored entry gets F10 only when no
 * other action uses it. `source` = the raw stored `controls` object: a stored boolean `autoLoot`
 * is kept, anything else (absent in v5 records) becomes the default (on). Kept separate from the
 * parallel M4.9 v6 step (hotbar 6–10); after the merge both run in the one v5 → v6 migration.
 */
export function migrateM410ToV6(
  bindings: Record<KeyActionId, KeySlots>,
  stored: Readonly<Record<string, unknown>>,
  source: Readonly<Record<string, unknown>>,
): { autoLoot: boolean; adminMenuBound: boolean } {
  const adminMenuBound = M410_KEY_ACTIONS.map((id) =>
    assignNewActionDefaults(bindings, stored, id),
  ).some(Boolean);
  return {
    autoLoot: salvageBoolean(source.autoLoot, DEFAULT_SETTINGS.controls.autoLoot),
    adminMenuBound,
  };
}

/** The default an action had before settings v7. */
function preV7Defaults(id: KeyActionId): KeySlots {
  return Object.hasOwn(PRE_M416_DEFAULTS, id)
    ? [...PRE_M416_DEFAULTS[id as MovedKeyAction]]
    : m416Defaults(id);
}

const sameSlots = (a: Readonly<KeySlots>, b: Readonly<KeySlots>): boolean =>
  a[0] === b[0] && a[1] === b[1];

/**
 * M4.16 settings v6 → v7 key migration (docs/milestones/M4.16.md §2.2), in place: each of
 * `MOVED_KEY_ACTIONS` still exactly on its old default moves to the new one; everything the player
 * changed himself stays. A new key that another action uses is skipped (never a conflict); when the
 * new primary key is taken the old one stays primary. Shift stays on `run_hold` for a player who had
 * switched „Vždy běžet“ on himself (`alwaysRunChosen`): for him it already is the key to walk.
 */
export function migrateBindingsToV7(
  bindings: Record<KeyActionId, KeySlots>,
  alwaysRunChosen: boolean,
): { moved: MovedKeyAction[]; alwaysRunBefore: boolean } {
  const untouched = MOVED_KEY_ACTIONS.filter(
    (id) =>
      sameSlots(bindings[id], PRE_M416_DEFAULTS[id]) && !(id === 'run_hold' && alwaysRunChosen),
  );
  // Give up the old keys first: F goes from the attack to talking.
  for (const id of untouched) bindings[id] = [null, null];
  const free = (code: string | null): code is string =>
    code !== null && !KEY_ACTION_IDS.some((id) => bindings[id].includes(code));
  for (const id of untouched) {
    const [primary, secondary] = m416Defaults(id);
    const old = PRE_M416_DEFAULTS[id][0];
    if (primary === null) continue;
    if (free(primary)) bindings[id] = [primary, free(secondary) ? secondary : null];
    else bindings[id] = [free(old) ? old : null, free(secondary) ? secondary : null];
  }
  return {
    moved: untouched.filter((id) => !sameSlots(bindings[id], PRE_M416_DEFAULTS[id])),
    alwaysRunBefore: alwaysRunChosen,
  };
}

/**
 * M4.18 (ADR 0072): release 20261223.1845 left the attack without a key, slot 1 of the bar had it. Now the bar is
 * for skills only, so whoever still has exactly those keys (attack none, camera on Q and E) gets the defaults of
 * today: `E` attacks, the arrows turn the camera. An attack unbound by hand under the later defaults stays unbound,
 * and nothing is taken from another action. In place, needs no mark in the record: the second run finds nothing.
 */
const ATTACK_KEY_MOVE = ['attack', 'camera_left', 'camera_right'] as const;
export function giveAttackItsKey(bindings: Record<KeyActionId, KeySlots>): boolean {
  if (!ATTACK_KEY_MOVE.every((id) => sameSlots(bindings[id], m416Defaults(id)))) return false;
  const [key] = keyActionDef('attack').defaults;
  const others = KEY_ACTION_IDS.filter((id) => !ATTACK_KEY_MOVE.some((moved) => moved === id));
  if (others.some((id) => bindings[id].includes(key))) return false;
  for (const id of ATTACK_KEY_MOVE) {
    const [first, second] = keyActionDef(id).defaults;
    bindings[id] = [first, second];
  }
  return true;
}

/**
 * R2.1 settings v7 → v8, in place: `hotbar_page` without a stored entry gets each Shift only when no other action uses it.
 * Returns true when it got one.
 */
export function migrateBindingsToV8(
  bindings: Record<KeyActionId, KeySlots>,
  stored: Readonly<Record<string, unknown>>,
): boolean {
  return assignNewActionDefaults(
    bindings,
    stored,
    'hotbar_page',
    keyActionDef('hotbar_page').defaults,
  );
}

/** A new action's default keys, each only when no other action uses that key (no conflict). */
function assignNewActionDefaults(
  bindings: Record<KeyActionId, KeySlots>,
  stored: Readonly<Record<string, unknown>>,
  action: KeyActionId,
  // M4.16: records without the action are older than v7: its old default first, v7 moves it.
  def: KeySlots = preV7Defaults(action),
): boolean {
  if (Object.hasOwn(stored, action)) return false;
  const slots: KeySlots = [null, null];
  let assigned = false;
  def.forEach((code, index) => {
    if (code === null) return;
    const taken = KEY_ACTION_IDS.some(
      (id) => id !== action && bindings[id].some((slot) => slot === code),
    );
    if (!taken) {
      slots[index] = code;
      assigned = true;
    }
  });
  bindings[action] = slots;
  return assigned;
}

function salvageInterface(value: unknown, showFps: unknown): InterfaceSettings {
  const fallback = DEFAULT_SETTINGS.interface;
  const source = isRecord(value) ? value : {};
  const zoom = source.minimapZoom;
  return {
    uiScale: isFiniteNumber(source.uiScale) ? normalizeUiScale(source.uiScale) : fallback.uiScale,
    showCompass: salvageBoolean(source.showCompass, fallback.showCompass),
    showMinimap: salvageBoolean(source.showMinimap, fallback.showMinimap),
    minimapRotate: salvageBoolean(source.minimapRotate, fallback.minimapRotate),
    minimapZoom:
      isFiniteNumber(zoom) &&
      Number.isInteger(zoom) &&
      zoom >= 0 &&
      zoom < MINIMAP_ZOOM_RADII_M.length
        ? zoom
        : fallback.minimapZoom,
    // M4.16 (settings v7): the FPS counter of older records was off by default, so on = wanted.
    monitor: salvageBoolean(source.monitor, showFps === true),
    showMapBots: salvageBoolean(source.showMapBots, fallback.showMapBots),
    // M4.11: added inside v6; missing = default (shown).
    showStatus: salvageBoolean(source.showStatus, fallback.showStatus),
    // M6.5: added inside v7; missing = default (shown).
    hideHead: salvageBoolean(source.hideHead, fallback.hideHead),
    // Added inside v8; missing = default (they speak).
    passingWords: salvageBoolean(source.passingWords, fallback.passingWords),
    // D2: added inside v8; missing = default (he speaks).
    companionWords: salvageBoolean(source.companionWords, fallback.companionWords),
  };
}

function defaults(firstQuality: QualityPreset): ClientSettings {
  return {
    ...structuredClone(DEFAULT_SETTINGS),
    graphics: { ...DEFAULT_SETTINGS.graphics, quality: firstQuality },
  };
}

/**
 * Parses a stored JSON string: valid → as is; older or missing `version` → every valid leaf kept
 * (numbers rounded/clamped), the rest from `DEFAULT_SETTINGS`, unknown keys dropped; null, broken
 * JSON, a non-object or a newer version → defaults. The salvaged result is then validated with
 * `ClientSettingsSchema` (failure → defaults). Never throws. M4.5 v2: a v1 record has no
 * `controls`/`interface` sections, so the salvage gives it their defaults (the v1 → v2 migration).
 */
export function parseStoredSettings(
  raw: string | null,
  firstQuality?: QualityPreset,
): ClientSettings {
  return loadStoredSettings(raw, firstQuality).settings;
}

/** M4.6: `parseStoredSettings` plus what the migration of an older record changed. */
export function loadStoredSettings(
  raw: string | null,
  firstQuality: QualityPreset = DEFAULT_SETTINGS.graphics.quality,
): {
  settings: ClientSettings;
  migration: SettingsMigration;
} {
  const fresh = () => ({
    settings: defaults(firstQuality),
    migration: { stopMoved: false, toV7: false },
  });
  if (raw === null) return fresh();
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return fresh();
  }
  if (!isRecord(data)) return fresh();
  // Written by a newer client: do not guess, use defaults (nothing is written back until the
  // player changes something).
  if (isFiniteNumber(data.version) && data.version > SETTINGS_VERSION) return fresh();
  // A record without a version is treated as the oldest one (v1).
  const fromVersion = isFiniteNumber(data.version) ? data.version : 1;
  const controls = salvageControls(data.controls, fromVersion);
  // Field-by-field salvage first (a single bad leaf must not reset everything), then the result
  // is validated with Zod like every `set()`; should salvage ever produce something the schema
  // rejects, defaults win.
  const salvaged = ClientSettingsSchema.safeParse({
    version: SETTINGS_VERSION,
    audio: salvageAudio(data.audio),
    graphics: salvageGraphics(data.graphics, firstQuality),
    camera: salvageCamera(data.camera),
    controls: controls.controls,
    interface: salvageInterface(
      data.interface,
      isRecord(data.graphics) ? data.graphics.showFps : undefined,
    ),
  });
  return salvaged.success
    ? {
        settings: salvaged.data,
        migration: { stopMoved: controls.stopMoved, toV7: fromVersion < 7 },
      }
    : fresh();
}

// --- store --------------------------------------------------------------------------------------

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Structural equality of plain JSON data (objects, arrays, primitives). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => Object.hasOwn(right, key) && deepEqual(left[key], right[key]));
}

/** `base` with the fields of its sections that differ between `from` and `to`. */
function withChanges(base: ClientSettings, from: ClientSettings, to: ClientSettings): unknown {
  const merged: Record<string, unknown> = { ...base };
  for (const name of Object.keys(to) as (keyof ClientSettings)[]) {
    if (name === 'version') continue;
    const [before, after] = [from[name], to[name]] as unknown as Record<string, unknown>[];
    const section = { ...base[name] } as Record<string, unknown>;
    for (const [field, value] of Object.entries(after ?? {})) {
      if (!deepEqual(before?.[field], value)) section[field] = value;
    }
    merged[name] = section;
  }
  return merged;
}

/** A record of this version; anything else is nothing to follow or to build on. */
function currentRecord(raw: string | null, firstQuality: QualityPreset): ClientSettings | null {
  try {
    const data: unknown = JSON.parse(raw ?? 'null');
    return isRecord(data) && data.version === SETTINGS_VERSION
      ? parseStoredSettings(raw, firstQuality)
      : null;
  } catch {
    return null;
  }
}

function defaultLog(message: string, _kind: StorageFailureKind, error: unknown): void {
  // eslint-disable-next-line no-console -- one debug line per failure kind (spec §4.2)
  console.debug(message, error);
}

export function createSettingsStore(options: SettingsStoreOptions): SettingsStore {
  const key = options.key ?? SETTINGS_STORAGE_KEY;
  const storage = options.storage;
  const firstQuality = options.firstQuality ?? DEFAULT_SETTINGS.graphics.quality;
  const log = options.log ?? defaultLog;
  const logged = new Set<StorageFailureKind>();
  const fail = (kind: StorageFailureKind, error: unknown) => {
    if (logged.has(kind)) return;
    logged.add(kind);
    log(`[settings] storage ${kind} failed; settings are kept in memory`, kind, error);
  };

  const read = (): string | null => {
    try {
      return storage?.getItem(key) ?? null;
    } catch (error) {
      fail('read', error);
      return null;
    }
  };
  /** The stored text this page read or wrote last: another one was written by another tab. */
  let seen = read();
  const write = (settings: ClientSettings): void => {
    if (!storage) return;
    const text = JSON.stringify(settings);
    try {
      storage.setItem(key, text);
      seen = text;
    } catch (error) {
      fail('write', error);
    }
  };

  const initial = loadStoredSettings(seen, firstQuality);
  let current = deepFreeze(initial.settings);
  const loaded = current;
  const migration = Object.freeze({ ...initial.migration });
  // M4.6: store the migrated bindings at once, so the "stop moved to X" notice shows only once.
  // M4.16: and so that a key set back by hand is never moved again.
  if (migration.stopMoved || migration.toV7) write(current);
  const listeners = new Set<(settings: ClientSettings) => void>();
  const notify = () => {
    // Iterate over a copy: unsubscribing during the notification is safe.
    for (const listener of [...listeners]) listener(current);
  };

  const set = (next: ClientSettings) => {
    // Zod returns a fresh object, so the caller's input is never frozen or kept.
    const parsed = ClientSettingsSchema.parse(next);
    if (deepEqual(parsed, current)) return;
    const stored = read();
    const other = stored === seen ? null : currentRecord(stored, firstQuality);
    const merged = other && ClientSettingsSchema.safeParse(withChanges(other, current, parsed));
    current = deepFreeze(merged?.success ? merged.data : parsed);
    write(current);
    notify();
  };

  return {
    loaded,
    migration,
    get: () => current,
    set,
    reread() {
      const stored = read();
      if (stored === seen) return;
      const other = currentRecord(stored, firstQuality);
      if (!other) return;
      seen = stored;
      if (deepEqual(other, current)) return;
      current = deepFreeze(other);
      notify();
    },
    reset: () => set(defaults(firstQuality)),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
