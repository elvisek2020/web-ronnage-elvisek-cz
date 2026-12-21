/**
 * Settings store (M4.4 §4.2, ADR 0013): loads `ClientSettings` from storage (salvage of valid
 * fields, defaults for the rest, the result validated with Zod), keeps them in memory as deep-frozen snapshots, persists every
 * change and notifies subscribers so changes apply at once. Storage failures (private mode, quota,
 * disabled storage) fall back to memory only.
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
  type GraphicsSettings,
  type QualityPreset,
} from './settings-schema';

/** The subset of `Storage` the store uses (tests pass a Map-backed fake). */
export type SettingsStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** Which storage operation failed (each kind is logged once per store). */
export type StorageFailureKind = 'read' | 'write';

export interface SettingsStoreOptions {
  /** `window.localStorage`, or null when it is unavailable (memory only). */
  storage: SettingsStorage | null;
  /** Defaults to `SETTINGS_STORAGE_KEY`. */
  key?: string;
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
   * the old value), persists them and notifies subscribers when something changed.
   */
  set(next: ClientSettings): void;
  /** Back to `DEFAULT_SETTINGS` (persisted, subscribers notified). */
  reset(): void;
  /** Called after every change (not immediately on subscribe). Returns an unsubscribe function. */
  subscribe(listener: (settings: ClientSettings) => void): () => void;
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
  };
}

function isQualityPreset(value: unknown): value is QualityPreset {
  return typeof value === 'string' && (QUALITY_PRESETS as readonly string[]).includes(value);
}

function salvageGraphics(value: unknown): GraphicsSettings {
  const fallback = DEFAULT_SETTINGS.graphics;
  const source = isRecord(value) ? value : {};
  return {
    quality: isQualityPreset(source.quality) ? source.quality : fallback.quality,
    showFps: salvageBoolean(source.showFps, fallback.showFps),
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
  };
}

function defaults(): ClientSettings {
  return structuredClone(DEFAULT_SETTINGS);
}

/**
 * Parses a stored JSON string: valid → as is; older or missing `version` → every valid leaf kept
 * (numbers rounded/clamped), the rest from `DEFAULT_SETTINGS`, unknown keys dropped; null, broken
 * JSON, a non-object or a newer version → defaults. The salvaged result is then validated with
 * `ClientSettingsSchema` (failure → defaults). Never throws. (There is no version older than
 * 1 yet; a future v2 adds its migration here.)
 */
export function parseStoredSettings(raw: string | null): ClientSettings {
  if (raw === null) return defaults();
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return defaults();
  }
  if (!isRecord(data)) return defaults();
  // Written by a newer client: do not guess, use defaults (nothing is written back until the
  // player changes something).
  if (isFiniteNumber(data.version) && data.version > SETTINGS_VERSION) return defaults();
  // Field-by-field salvage first (a single bad leaf must not reset everything), then the result
  // is validated with Zod like every `set()`; should salvage ever produce something the schema
  // rejects, defaults win.
  const salvaged = ClientSettingsSchema.safeParse({
    version: SETTINGS_VERSION,
    audio: salvageAudio(data.audio),
    graphics: salvageGraphics(data.graphics),
    camera: salvageCamera(data.camera),
  });
  return salvaged.success ? salvaged.data : defaults();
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

function defaultLog(message: string, _kind: StorageFailureKind, error: unknown): void {
  // eslint-disable-next-line no-console -- one debug line per failure kind (spec §4.2)
  console.debug(message, error);
}

export function createSettingsStore(options: SettingsStoreOptions): SettingsStore {
  const key = options.key ?? SETTINGS_STORAGE_KEY;
  const storage = options.storage;
  const log = options.log ?? defaultLog;
  const logged = new Set<StorageFailureKind>();
  const fail = (kind: StorageFailureKind, error: unknown) => {
    if (logged.has(kind)) return;
    logged.add(kind);
    log(`[settings] storage ${kind} failed; settings are kept in memory`, kind, error);
  };

  let raw: string | null = null;
  try {
    raw = storage?.getItem(key) ?? null;
  } catch (error) {
    fail('read', error);
  }

  let current = deepFreeze(parseStoredSettings(raw));
  const loaded = current;
  const listeners = new Set<(settings: ClientSettings) => void>();

  const set = (next: ClientSettings) => {
    // Zod returns a fresh object, so the caller's input is never frozen or kept.
    const parsed = ClientSettingsSchema.parse(next);
    if (deepEqual(parsed, current)) return;
    current = deepFreeze(parsed);
    if (storage) {
      try {
        storage.setItem(key, JSON.stringify(current));
      } catch (error) {
        fail('write', error);
      }
    }
    // Iterate over a copy: unsubscribing during the notification is safe.
    for (const listener of [...listeners]) listener(current);
  };

  return {
    loaded,
    get: () => current,
    set,
    reset: () => set(DEFAULT_SETTINGS),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
