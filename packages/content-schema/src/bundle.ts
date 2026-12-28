import { z } from 'zod';
import { AppearanceCatalogSchema } from './appearance';
import { AssetManifestSchema } from './assets';
import { AudioManifestSchema } from './audio';
import { BotsContentSchema } from './bots';
import { GuestsContentSchema } from './guests';
import { CompanionSchema } from './companions';
import { BranchesContentSchema } from './branches';
import { EncounterSchema } from './encounters';
import { EventsContentSchema } from './events';
import { GearSetsSchema } from './gear-sets';
import { ZoneMapSchema } from './maps';
import { ModerationSchema } from './moderation';
import { DialogueSchema, NpcSchema, ShopSchema } from './npcs';
import { QuestsContentSchema } from './quests';
import {
  BalanceSchema,
  ClassSchema,
  DropTableSchema,
  I18nCatalogSchema,
  ItemSchema,
  MobSchema,
  ZoneSchema,
} from './schemas';
import { SkillSchema } from './skills';
import { TutorialSchema } from './tutorial';
import { VisualsSchema } from './visuals';
import { VoicesContentSchema } from './voices';
import { WalkPlanSchema } from './walks';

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
 * v9 (M4.8, ADR 0025): required `balance.regen.sit_factor` (regeneration multiplier while sitting),
 * optional visuals rule `sit_pose` and the tutorial key action `sit` (docs/milestones/M4.8.md §6).
 * M4.8 was never released on its own: its v9 ships inside v10.
 * v10 (one shared bump of the night release: M5 + M7, includes all v9 changes of M4.8 above).
 * M5: item `rarity`/`icon`/`visual`/`classes`/`req_level`/`description_key` and the new `stats`
 * shape (`ItemStatsSchema`: flat bonuses + `atk_speed_pct`), mob `rank`, zone spawn `rare`,
 * `balance.inventory` {slots, max_stack, use_cooldown_s}, `balance.loot`,
 * `balance.ui.rarity_colors` + `rare_mob_color` (docs/milestones/M5.md §5).
 * M7 (ADR 0031): skills are flat records with an effect union (`SkillSchema` in skills.ts:
 * `desc_key`, `icon`, `vfx`, `level_required`, `mp_cost`, `cooldown_s`, `cast_time_s`, `range_m`,
 * `target`, `effects`; the old `classes`/`levels`/`effect` are gone), class `skills`, mob `skills`
 * and `ai.pack_call`/`ai.flee`, required `balance.skills` (docs/milestones/M7.md §4).
 * M5.1 (ADR 0033) added the optional `events` part (content/events.yaml: invasions, XP boost,
 * schedule) and the optional `balance.ui.event_mob_color`, additive: no format bump.
 * v11 (M4.10, ADR 0035, review architecture-1): new REQUIRED fields `balance.loot.auto_pickup_radius_m`
 * (automatic pickup), `balance.loot.expiry_warning_s` (last seconds of a drop) and
 * `balance.ui.loot_label_radius_m` (short labels of nearby drops), so an older format-10 bundle is
 * refused by the version literal instead of failing deep inside the strict schema. One bump for the
 * M4.10 release (M4.9, built in parallel, keeps the shape; the merge keeps a single v11).
 * v11 (M6.2 "Větší svět", ADR 0038–0041, docs/milestones/M6.2.md §4): ground types `sand`, `mud`,
 * `heath`, `boardwalk`, `ash`, `ember`, `snow`; 18 new prop models (`waystone`, trees, ruins,
 * settlement pieces, `waterfall`); mob models `snake`, `frog`, `wasp`, `stag`, `deer`, `fox`,
 * `bull`; map `height` (client height field) and `biome` (region grid); zone `waystones` and
 * `respawn_points`; area `discover` and `vista`; optional `balance.world` and
 * `balance.ai.dormancy`; asset load group `region`; optional `visuals.atmosphere`. The 1024 m zone
 * itself needs no format change (`MAX_ZONE_EXTENT_M` was 1024 since M2, 2048 since protocol v11).
 * M6.3 only appends enum values and optional fields (`MapProp.style`, `storeys`, audio `port`).
 * v12 (M4.13, docs/milestones/M4.13.md §2): new REQUIRED `balance.ai.chase {provoked_s,
 * max_leash_factor, evade_after_s, evade_level_gap}`; optional mob `ai.leash_reset`; mob `ai.flee.distance_m` at most 12 (was 40).
 * v13 (M6, ADR 0049, ADR 0050, docs/milestones/M6.md §4): new collections `npcs` and `dialogues`;
 * rewritten `shops` {price_factor, stock} and zone `npcs` {npc, x, z, face}; REQUIRED `balance.npc`
 * and `balance.shop`; 21 more `ITEM_ICONS`; required sound `coins` and the optional quest sounds of
 * M6.1; optional character clips `npc_*`; `MAX_ZONE_EXTENT_M` 2048. M6.1 (optional part `quests`)
 * and M6.3 build on it without another bump while it is unreleased.
 * M4.19 (ADR 0064) added the optional part `bots` (content/bots.yaml), additive: no format bump.
 * M6.5 (ADR 0083, 0085, 0086) adds only optional things: parts `walks` and `voices`, `balance.chest`, `balance.npc.walk`,
 * `npc.chest`, `npc.route` of a placement, the dialogue option `chest`, the condition `at_stop`, two roles.
 * R2.4 adds only optional things: parts `encounters` and `sets`, `zone.portals`, `damage.hp_share`, `ground.at: near`, the quest
 * objective `encounter`.
 * P1 (ADR 0095) adds only optional things: `zone.tide`, `balance.tide`, `map.tide`, `portal.look`, two ground types and a biome.
 * G1 (ADR 0098) adds the optional part `guests` (content/guests.yaml).
 * D2 (ADR 0100) adds only optional things: the part `companions` and `balance.companions`.
 */
export const CONTENT_FORMAT_VERSION = 13;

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
  npcs: NpcSchema,
  dialogues: DialogueSchema,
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
  npcs: 'npc',
  dialogues: 'dialogue',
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
  /** M6: people (placed by `zone.npcs`) and what they say. */
  npcs: z.record(z.string(), NpcSchema),
  dialogues: z.record(z.string(), DialogueSchema),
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
  /**
   * M5.1 town invasions, XP boost rules and schedule from content/events.yaml (sim module
   * `events`, server schedule); absent when the file is missing (no events, XP factor 1).
   */
  events: EventsContentSchema.optional(),
  /**
   * M6.1 (ADR 0051): quests, chapters, contract boards and quest objects from content/quests/*.yaml;
   * absent without content/quests/rules.yaml (the sim module `quests` then does nothing).
   */
  quests: QuestsContentSchema.optional(),
  /** R2.4: fights of one character alone from content/encounters/*.yaml, by id; absent = none. */
  encounters: z.record(z.string(), EncounterSchema).optional(),
  /** R2.4: pieces that are worth more together, from content/sets.yaml; absent = none. */
  sets: GearSetsSchema.optional(),
  /** R3 (ADR 0093): the two answers of every class from content/branches.yaml; absent = no buttons ever change. */
  branches: BranchesContentSchema.optional(),
  /** M4.19 (ADR 0064): bots of the server from content/bots.yaml; absent = the feature is off. */
  bots: BotsContentSchema.optional(),
  /** G1 (ADR 0098): names and limits of guests from content/guests.yaml (server only); absent = nobody plays as a guest. */
  guests: GuestsContentSchema.optional(),
  /**
   * D2 (ADR 0100): who goes with whoever is alone, from content/companions/*.yaml, by id. Read it through `activeCompanions` of @ronnage/shared: it is here
   * while they sleep, too, but their people, talks, places and quests then are in no other part.
   */
  companions: z.record(z.string(), CompanionSchema).optional(),
  /**
   * M6.5 (ADR 0085): the routes of `zone.npcs` compiled by content-build, by NPC id; absent when nobody walks. Server and
   * client ask the same functions about it (`walks.ts` of @ronnage/shared).
   */
  walks: z.record(z.string(), WalkPlanSchema).optional(),
  /** M6.5 (ADR 0086): spoken greetings from content/voices.yaml (client only); absent = nobody speaks. */
  voices: VoicesContentSchema.optional(),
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
