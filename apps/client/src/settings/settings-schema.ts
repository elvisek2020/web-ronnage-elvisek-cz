/**
 * Client settings (M4.4 §4, ADR 0013): stored only in this browser (localStorage). On load the
 * store salvages valid fields by hand (defaults for the rest) and validates the result with this
 * schema; every `set()` is validated with it too. Final contract – writers do not change the shape; a new field means a new
 * `version` with a migration in `settings-store.ts`.
 */
import { z } from 'zod';

/** localStorage key; the `v1` suffix and the `version` field both guard future migrations. */
export const SETTINGS_STORAGE_KEY = 'ronnage.settings.v1';
export const SETTINGS_VERSION = 1;

/** Mixer channels: master on top, the other four are buses below it. */
export const AUDIO_CHANNELS = ['master', 'music', 'sfx', 'ui', 'ambient'] as const;
export type AudioChannel = (typeof AUDIO_CHANNELS)[number];

export const QUALITY_PRESETS = ['low', 'medium', 'high'] as const;
export type QualityPreset = (typeof QUALITY_PRESETS)[number];

/** Volume slider range (percent, whole numbers). */
export const VOLUME_MIN = 0;
export const VOLUME_MAX = 100;

/** Camera drag sensitivity multiplier range and slider step. */
export const CAMERA_SENSITIVITY_MIN = 0.25;
export const CAMERA_SENSITIVITY_MAX = 3;
export const CAMERA_SENSITIVITY_STEP = 0.05;

export const VolumeSchema = z.number().int().min(VOLUME_MIN).max(VOLUME_MAX);

export const AudioChannelSettingsSchema = z.strictObject({
  volume: VolumeSchema,
  muted: z.boolean(),
});
export type AudioChannelSettings = z.output<typeof AudioChannelSettingsSchema>;

export const AudioSettingsSchema = z.strictObject({
  master: AudioChannelSettingsSchema,
  music: AudioChannelSettingsSchema,
  sfx: AudioChannelSettingsSchema,
  ui: AudioChannelSettingsSchema,
  ambient: AudioChannelSettingsSchema,
});
export type AudioSettings = z.output<typeof AudioSettingsSchema>;

export const GraphicsSettingsSchema = z.strictObject({
  quality: z.enum(QUALITY_PRESETS),
  /** Small FPS counter in a corner. */
  showFps: z.boolean(),
});
export type GraphicsSettings = z.output<typeof GraphicsSettingsSchema>;

export const CameraSettingsSchema = z.strictObject({
  /** Multiplier of the right-drag rotation speed. */
  sensitivity: z.number().min(CAMERA_SENSITIVITY_MIN).max(CAMERA_SENSITIVITY_MAX),
  /** Reverses the rotation direction (drag and Q/E). */
  invert: z.boolean(),
});
export type CameraSettings = z.output<typeof CameraSettingsSchema>;

export const ClientSettingsSchema = z.strictObject({
  version: z.literal(SETTINGS_VERSION),
  audio: AudioSettingsSchema,
  graphics: GraphicsSettingsSchema,
  camera: CameraSettingsSchema,
});
export type ClientSettings = z.output<typeof ClientSettingsSchema>;

/** Defaults: `high` = the renderer as it was before M4.4; moderate volumes. */
export const DEFAULT_SETTINGS: ClientSettings = {
  version: SETTINGS_VERSION,
  audio: {
    master: { volume: 80, muted: false },
    music: { volume: 60, muted: false },
    sfx: { volume: 80, muted: false },
    ui: { volume: 60, muted: false },
    ambient: { volume: 50, muted: false },
  },
  graphics: { quality: 'high', showFps: false },
  camera: { sensitivity: 1, invert: false },
};
