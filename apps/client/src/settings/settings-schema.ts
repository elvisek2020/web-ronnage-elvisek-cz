/**
 * Client settings (M4.4 §4, ADR 0013): stored only in this browser (localStorage). On load the
 * store salvages valid fields by hand (defaults for the rest) and validates the result with this
 * schema; every `set()` is validated with it too. Final contract – writers do not change the shape; a new field means a new
 * `version` with a migration in `settings-store.ts`.
 *
 * v2 (M4.5, docs/milestones/M4.5.md §7.7): `controls` (key bindings from `input/keymap.ts`,
 * "always run") and `interface` (UI scale, compass, minimap, ping). A v1 record keeps its audio,
 * graphics and camera values and gets the new sections' defaults (same storage key).
 *
 * v3 (M4.6, docs/milestones/M4.6.md §7.7): `camera.autoFollow` (camera turns behind the character
 * while it moves forward with the keys) and the M4.6 key actions (`move_*`, `stop` on X). A v2
 * record is migrated in `settings-store.ts` (writer W3): `stop` still on its v2 default S moves to
 * X; the new actions get their defaults unless another action already uses that key (then the slot
 * stays empty).
 *
 * v4 (M4.8, docs/milestones/M4.8.md §7.3): `controls.clickAttack` ('instant' = a left click on a
 * creature selects and attacks it at once, the default; 'second_click' = the first click selects,
 * a click on the already selected creature attacks) and the key action `sit` (default V). A v3
 * record is migrated in `settings-store.ts` (writer W3): `clickAttack` gets the default, `sit`
 * gets V unless another action already uses V (then the slot stays empty).
 *
 * v5 (M5 + M7, one bump, docs/milestones/M7.md §9.3 and §15): the M5 key actions `pickup` (G) and
 * `inventory` (I) and the M7 key actions `hotbar_1`…`hotbar_5` (1–5), `target_attacker` (T) and
 * `skill_book` (K). A v4 record is migrated once in `settings-store.ts`: the M5 actions through
 * `ADDITIVE_ACTIONS`, then the M7 actions through `migrateBindingsToV5`; each new action gets its
 * default key only when no other action already uses it.
 *
 * v6 (M4.9, docs/milestones/M4.9.md §5.5): the 10-slot action bar adds the key actions
 * `hotbar_6`…`hotbar_10` (6–9, 0). A v5 (or older) record is migrated once in `settings-store.ts`
 * (`migrateBindingsToV6`, after every older step); each gets its default key only when free. The
 * shape is unchanged (the M4.9 controls hint removal had no setting).
 * v6 also carries M4.10 (docs/milestones/M4.10.md §8.6): `controls.autoLoot` („Automaticky sbírat
 * kořist“, default on; the client sends `set_auto_loot` after every `self`) and the key action
 * `admin_menu` (F10). Both steps run in the ONE v5 → v6 migration, each its own function:
 * `migrateBindingsToV6` (M4.9) first, so its digit keys are taken before `migrateM410ToV6` looks
 * for a free F10; `SETTINGS_VERSION` stays 6.
 * M4.11 (docs/milestones/M4.11.md §5) adds `interface.showStatus` (default true) without a bump:
 * the salvage in `settings-store.ts` fills a missing field with its default.
 *
 * v7 (M4.16, docs/milestones/M4.16.md §2): new default keys and running by default (untouched old
 * defaults move, `controls.keysNotice` asks for one quiet notice), `interface.monitor` replaces
 * `graphics.showFps` and `interface.showPing`. `graphics` and `interface.showMapBots` stay on this device;
 * the rest follows the account (`account-settings/`, ADR 0056).
 *
 * v8 (R2.1, docs/milestones/R2.md §6.3): the key action `hotbar_page` (the other page of the action bar, Shift). An older
 * record gets Shift only when no other action uses it (`migrateBindingsToV8`).
 */
import { z } from 'zod';
import {
  defaultBindings,
  isBindableCode,
  KEY_ACTION_IDS,
  KEYS_NOTICE_CHANGES,
  type KeyActionId,
} from '../input/keymap';

/** localStorage key; the `v1` suffix and the `version` field both guard future migrations. */
export const SETTINGS_STORAGE_KEY = 'ronnage.settings.v1';
export const SETTINGS_VERSION = 8;

/** Mixer channels: master on top, the others are buses below it (`voice` = spoken greetings, M6.5). */
export const AUDIO_CHANNELS = ['master', 'music', 'sfx', 'ui', 'ambient', 'voice'] as const;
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
  voice: AudioChannelSettingsSchema,
});
export type AudioSettings = z.output<typeof AudioSettingsSchema>;

export const GraphicsSettingsSchema = z.strictObject({
  quality: z.enum(QUALITY_PRESETS),
  /** „Šetřit baterii“ (`renderQualityOf`): half of the pictures, none finer than the page. Added inside v8 like `showStatus`; stays on this device. */
  saveBattery: z.boolean(),
});
export type GraphicsSettings = z.output<typeof GraphicsSettingsSchema>;

export const CameraSettingsSchema = z.strictObject({
  /** Multiplier of the right-drag rotation speed. */
  sensitivity: z.number().min(CAMERA_SENSITIVITY_MIN).max(CAMERA_SENSITIVITY_MAX),
  /** Reverses the rotation direction (drag and Q/E). */
  invert: z.boolean(),
  /**
   * M4.6: while the character moves forward (or diagonally forward) with the movement keys, the
   * camera yaw eases behind it; a user rotation (drag, Q/E) always wins.
   */
  autoFollow: z.boolean(),
});
export type CameraSettings = z.output<typeof CameraSettingsSchema>;

/** M4.5: one binding slot: a bindable `KeyboardEvent.code` or null (empty). */
export const KeySlotSchema = z
  .string()
  .refine(isBindableCode, { error: 'not a bindable key code' })
  .nullable();

/** M4.5: `[primary, secondary]` keys of every rebindable action (`KEY_ACTIONS`). */
export const KeyBindingsSchema = z.strictObject(
  Object.fromEntries(
    KEY_ACTION_IDS.map((id) => [id, z.tuple([KeySlotSchema, KeySlotSchema])]),
  ) as Record<KeyActionId, z.ZodTuple<[typeof KeySlotSchema, typeof KeySlotSchema], null>>,
);

/** M4.8: what a left click on a creature does (`controls.clickAttack`). */
export const CLICK_ATTACK_MODES = ['instant', 'second_click'] as const;
export type ClickAttackMode = (typeof CLICK_ATTACK_MODES)[number];

export const ControlsSettingsSchema = z.strictObject({
  /** Conflicts are allowed by the schema; the rebinding UI prevents them (`findConflicts`). */
  bindings: KeyBindingsSchema,
  /** Run by default; holding a `run_hold` key then walks (effective run = alwaysRun XOR held). */
  alwaysRun: z.boolean(),
  /** M4.8: left click on a creature attacks at once (`instant`) or on the second click. */
  clickAttack: z.enum(CLICK_ATTACK_MODES),
  /**
   * M4.10 (settings v6): the character picks up nearby loot it may take by itself (server side,
   * `balance.loot.auto_pickup_radius_m`); sent as `set_auto_loot {on}` after every `self`.
   */
  autoLoot: z.boolean(),
  /**
   * When the own target dies, the next creature that attacks the character is selected, and attacked when the player
   * attacked (`features/combat/next-target.ts`). Added inside v7 like `interface.showStatus`.
   */
  nextAttacker: z.boolean(),
  /**
   * M4.16 (settings v7): what the migration changed for this player and he has not been told yet; the
   * first world visit shows the notice and clears it (`App.showKeysNotice`).
   */
  keysNotice: z.array(z.enum(KEYS_NOTICE_CHANGES)).max(KEYS_NOTICE_CHANGES.length),
});
export type ControlsSettings = z.output<typeof ControlsSettingsSchema>;

/** M4.5: UI scale range (multiplier of the HUD's root font size) and slider step. */
export const UI_SCALE_MIN = 0.8;
export const UI_SCALE_MAX = 1.4;
export const UI_SCALE_STEP = 0.05;

/**
 * M4.5: visible radius of the minimap in metres per zoom step (index = `minimapZoom`). A minimap
 * click is measured from the drawn position, the server measures `max_target_distance_m` (80 m,
 * balance.yaml) from its own: the drawn figure may lead by `run speed × FOLLOW_LEAD_S` and differ
 * by up to `SNAP_ERROR_M`, so the widest radius stays well inside the limit (marks.test.ts).
 */
export const MINIMAP_ZOOM_RADII_M = [24, 40, 60, 72] as const;

export const InterfaceSettingsSchema = z.strictObject({
  uiScale: z.number().min(UI_SCALE_MIN).max(UI_SCALE_MAX),
  showCompass: z.boolean(),
  showMinimap: z.boolean(),
  /** true = the minimap turns with the camera (camera forward is up), false = north up. */
  minimapRotate: z.boolean(),
  /** Index into `MINIMAP_ZOOM_RADII_M`. */
  minimapZoom: z
    .number()
    .int()
    .min(0)
    .max(MINIMAP_ZOOM_RADII_M.length - 1),
  /** M4.16: „Monitor výkonu“ at the bottom left (`ui/perf-monitor/`). */
  monitor: z.boolean(),
  /** Bots of the server on the atlas of staff (switch „Pocestní“ in its legend); per device. */
  showMapBots: z.boolean(),
  /**
   * M4.11 (docs/milestones/M4.11.md §5): the top-left status box of the world HUD (connection,
   * character, zone, players). Default on. Added inside v6: the field-by-field salvage gives a
   * stored v6 record without it the default, so `SETTINGS_VERSION` stays 6.
   */
  showStatus: z.boolean(),
  /**
   * M6.5 (ADR 0084): nobody sees the helmet or hood of the own character (`set_look`). Added inside v7 like `showStatus`;
   * follows the account in the section `view`.
   */
  hideHead: z.boolean(),
  /**
   * People say something, heard and read, when the character walks past (`features/passing`). Its switch stands in „Zvuk“. Added inside v8
   * like `showStatus`; follows the account in the section `view`.
   */
  passingWords: z.boolean(),
  /** D2: the companion says something on the way (`features/sidekick`); „Uhni!“ comes always. Added inside v8, follows the account in `view`. */
  companionWords: z.boolean(),
});
export type InterfaceSettings = z.output<typeof InterfaceSettingsSchema>;

export const ClientSettingsSchema = z.strictObject({
  version: z.literal(SETTINGS_VERSION),
  audio: AudioSettingsSchema,
  graphics: GraphicsSettingsSchema,
  camera: CameraSettingsSchema,
  /** M4.5 */
  controls: ControlsSettingsSchema,
  /** M4.5 */
  interface: InterfaceSettingsSchema,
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
    voice: { volume: 85, muted: false },
  },
  graphics: { quality: 'high', saveBattery: false },
  camera: { sensitivity: 1, invert: false, autoFollow: true },
  controls: {
    bindings: defaultBindings(),
    alwaysRun: true,
    clickAttack: 'instant',
    autoLoot: true,
    nextAttacker: true,
    keysNotice: [],
  },
  interface: {
    uiScale: 1,
    showCompass: true,
    showMinimap: true,
    minimapRotate: true,
    minimapZoom: 1,
    monitor: false,
    showMapBots: true,
    showStatus: true,
    hideHead: false,
    passingWords: true,
    companionWords: true,
  },
};
