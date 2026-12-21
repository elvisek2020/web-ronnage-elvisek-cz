import { z } from 'zod';
import { AppearanceCatalogSchema } from './appearance';
import { AssetManifestSchema } from './assets';
import { AudioManifestSchema } from './audio';
import { ZoneMapSchema } from './maps';
import { ModerationSchema } from './moderation';
import {
  BalanceSchema,
  ClassSchema,
  DropTableSchema,
  I18nCatalogSchema,
  ItemSchema,
  MobSchema,
  ShopSchema,
  SkillSchema,
  ZoneSchema,
} from './schemas';
import { TutorialSchema } from './tutorial';
import { VisualsSchema } from './visuals';

/**
 * Bump when the bundle shape changes incompatibly. v2 (M2): `maps`, `balance.movement`/`aoi`.
 * v3 (M3): mob `appearance` + `stats.attack_range`, class `combat`, zone spawns by `area`,
 * `balance.combat`/`regen`/`spawn`/`ai`. v4 (M4): class `combat.matk/mdef` + `growth`,
 * `balance.progression` (XP table) and `balance.stats` (attribute factors). v5 (M4.2): ground type
 * `ford`, prop model `signpost` + `MapProp.label_key`, mob model `critter`,
 * `balance.movement.max_detour_path_length_m`.
 * M4.4 added the optional `audio` part (client audio manifest), additive: bundles without it
 * stay valid and the server ignores it (docs/milestones/M4.4.md §5).
 * v6 (M4.3): `appearance` (customisation catalog), `assets` (licence manifest), `visuals` (client
 * render mapping), class `appearance` {color, outfit, weapon?, offhand?, attack_anim, defaults},
 * prop model `ruin_tower` (docs/milestones/M4.3.md §5).
 * v7 (M4.5): zone `areas` (named rectangles with kind and level range), `balance.movement`
 * `run_factor` + `run_combat_lockout_s`, `balance.ui.con_bands`, optional visuals rule
 * `run_clip_speed_mps` (docs/milestones/M4.5.md §5).
 * v8 (M4.6): `balance.movement.steer_timeout_s` (keyboard steering) and the required `tutorial`
 * part from content/tutorial.yaml (first-steps guide, client only; docs/milestones/M4.6.md §6).
 * M4.7 added the optional `moderation` part (chat limits, report/block rules, word filter from
 * content/moderation.yaml), additive like `audio`: no format bump (docs/milestones/M4.7.md §5).
 */
export const CONTENT_FORMAT_VERSION = 8;

/** Supported locales; `cs` is the only one in MVP. */
export const LOCALES = ['cs'] as const;
export type Locale = (typeof LOCALES)[number];

/**
 * Entity collections: bundle key == folder under content/ (one YAML file per entity).
 * content-build iterates this list, so adding a collection here is enough to load it.
 */
export const CONTENT_COLLECTIONS = {
  mobs: MobSchema,
  items: ItemSchema,
  skills: SkillSchema,
  drop_tables: DropTableSchema,
  zones: ZoneSchema,
  classes: ClassSchema,
  shops: ShopSchema,
} as const;
export type ContentCollectionKey = keyof typeof CONTENT_COLLECTIONS;

/** Id prefix of each collection: an entity in content/mobs/<name>.yaml has id `mob.<name>`. */
export const CONTENT_ID_PREFIXES = {
  mobs: 'mob',
  items: 'item',
  skills: 'skill',
  drop_tables: 'drop',
  zones: 'zone',
  classes: 'class',
  shops: 'shop',
} as const satisfies Record<ContentCollectionKey, string>;

/** Records are keyed by entity id; keys are sorted so the bundle is deterministic. */
export const ContentBundleSchema = z.strictObject({
  format_version: z.literal(CONTENT_FORMAT_VERSION),
  mobs: z.record(z.string(), MobSchema),
  items: z.record(z.string(), ItemSchema),
  skills: z.record(z.string(), SkillSchema),
  drop_tables: z.record(z.string(), DropTableSchema),
  zones: z.record(z.string(), ZoneSchema),
  classes: z.record(z.string(), ClassSchema),
  shops: z.record(z.string(), ShopSchema),
  /**
   * Compiled Tiled maps keyed by map id (`map.greenhollow` = content/maps/greenhollow.tmj). Not a
   * YAML collection: content-build imports the .tmj files (ADR 0007).
   */
  maps: z.record(z.string(), ZoneMapSchema),
  balance: BalanceSchema,
  /** Client audio manifest from content/audio.yaml (M4.4); absent when the file is missing. */
  audio: AudioManifestSchema.optional(),
  /**
   * Chat and moderation rules from content/moderation.yaml (M4.7; server chat service, client
   * profanity masking); absent when the file is missing (the server then disables chat).
   */
  moderation: ModerationSchema.optional(),
  /** Character customisation catalog from content/appearance.yaml (M4.3, server + client). */
  appearance: AppearanceCatalogSchema,
  /** Licence manifest of shipped files from content/assets.yaml (M4.3; client credits, tools). */
  assets: AssetManifestSchema,
  /** Render mapping from content/visuals/{characters,world}.yaml (M4.3, client only). */
  visuals: VisualsSchema,
  /** First-steps guide from content/tutorial.yaml (M4.6, client only; the server ignores it). */
  tutorial: TutorialSchema,
  i18n: z.strictObject({ cs: I18nCatalogSchema }),
});

/** The compiled content (content/dist/content.bundle.json), shared by server, sim and client. */
export type ContentBundle = z.output<typeof ContentBundleSchema>;

/** Parse an untrusted bundle (e.g. JSON read from disk); throws a ZodError on mismatch. */
export function parseContentBundle(data: unknown): ContentBundle {
  return ContentBundleSchema.parse(data);
}
