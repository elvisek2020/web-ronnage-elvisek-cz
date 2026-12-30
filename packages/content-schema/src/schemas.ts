/**
 * Zod schemas for content YAML (PRD §10). One file per entity in content/<collection>/*.yaml.
 * Schemas validate a single document; references between documents (drop -> item, ...) and
 * i18n keys are checked by tools/content-build.
 */
import { z } from 'zod';
import {
  ClassId,
  CurrencyId,
  DropTableId,
  HexColor,
  I18nKey,
  ItemId,
  MobId,
  NonNegative,
  NonNegativeInt,
  Positive,
  PositiveInt,
  Probability,
  SkillId,
  Vec2,
  ZoneId,
} from './common';
import { AssetId, ClassAppearanceSchema } from './appearance';
import { LookId, WEAR_SLOTS } from './wardrobe';
import { MobFleeSchema, MobPackCallSchema, SkillRulesSchema } from './skills';
import { GroundTypeSchema, MapId } from './maps';
import { MarkRulesSchema } from './marks';
import { MobPersonSchema } from './mob-person';
import { MobFightersSchema, MobTenantShape } from './mob-tenant';
import { LAMP_LIMITS, ZoneLampsSchema } from './lamps';
import { ChestRulesSchema } from './chest';
import { PartyRulesSchema } from './party'; // D1
import { CompanionRulesSchema } from './companions'; // D2
import { PORTAL_LIMITS, PortalSchema } from './portals';
import { NpcPlacementSchema, NpcRulesSchema, ShopRulesSchema } from './npcs';
import { SpawnPhaseSchema, TideRulesSchema, ZoneTideSchema } from './tide';
import {
  AiDormancySchema,
  AreaDiscoverSchema,
  AreaVistaSchema,
  RespawnPointSchema,
  WaystoneSchema,
  WorldRulesSchema,
} from './world';

/**
 * Largest zone extent in metres on either axis. Zone state positions travel as 16-bit quantised
 * floats over 0..MAX_ZONE_EXTENT_M (`STATE_POSITION_MAX_M` in @ronnage/protocol must match;
 * content-build checks it). M6: 2048 (was 1024), together with protocol v11.
 */
export const MAX_ZONE_EXTENT_M = 2048;

export const CombatStatsSchema = z.strictObject({
  hp: PositiveInt,
  mp: NonNegativeInt,
  patk: NonNegative,
  pdef: NonNegative,
  matk: NonNegative,
  mdef: NonNegative,
  /** Attacks per second. */
  atk_speed: Positive,
  /** Metres per second. */
  move_speed: Positive,
  /** Reach of the auto-attack in metres (centre to centre; M3). */
  attack_range: Positive,
});

/**
 * Procedural low-poly creature models the client can build (M3). The client maps each id to a
 * primitive-based mesh; content picks one plus a tint and a scale. M4.2 adds `critter`: a small
 * long-eared field animal (beginner mobs); an unknown model falls back to the wolf on the client.
 * M6.2 (docs/milestones/M6.2.md §9.1) appends `snake`, `frog`, `wasp`, `stag` (GLB from the CC0
 * packs, priority 1) and `deer`, `fox`, `bull` (priority 2; until their GLB exists they render as
 * tinted stag / wolf / boar through `content/visuals/characters.yaml` `creatures`).
 */
export const MOB_MODELS = [
  'wolf',
  'boar',
  'spider',
  'beetle',
  'critter',
  // --- M6.2 ---
  'snake',
  'frog',
  'wasp',
  'stag',
  'deer',
  'fox',
  'bull',
  // --- M6.5: walks with people of the road (`WALK_ANIMALS`) ---
  'donkey',
  // --- R2.2: a dressed character (`MobAppearance.person`) ---
  'person',
  // --- P4: a standing stone, drawn by the own code of the client (`MobAppearance.roof` and calls are for creatures that live) ---
  'stone',
] as const;
export const MobModelSchema = z.enum(MOB_MODELS);
export type MobModel = z.output<typeof MobModelSchema>;

/** Placeholder visuals of a mob until real models exist (M3). */
export const MobAppearanceSchema = z
  .strictObject({
    model: MobModelSchema,
    color: HexColor,
    /** Uniform scale of the model (1 = the model's natural size). */
    scale: Positive.max(5).default(1),
    /** R2.2: who the person is; exactly with `model: person`. */
    person: MobPersonSchema.optional(),
    /** P2, P3: the house on its back, what it says and how it leaves (./mob-tenant.ts). Client only. */
    ...MobTenantShape,
  })
  .superRefine((appearance, ctx) => {
    if (appearance.person && (appearance.roof ?? appearance.calls ?? appearance.defeat)) {
      ctx.addIssue({
        code: 'custom',
        path: ['roof'],
        message: 'roof, calls and defeat of a person stand in `person`',
      });
    }
    if (appearance.defeat === 'moves_out' && !appearance.roof) {
      ctx.addIssue({
        code: 'custom',
        path: ['defeat'],
        message: 'nobody moves out without a roof',
      });
    }
    if ((appearance.model === 'person') !== (appearance.person !== undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['person'],
        message: 'is required for model "person" and only allowed there',
      });
    }
  });

/**
 * M5 (docs/milestones/M5.md §5.2): `rare` = a named rare mob (own template, better drops, distinct
 * nameplate colour `balance.ui.rare_mob_color`, `MobState.rare`). Zone spawns reference rare
 * templates through `ZoneSpawn.rare`; content-build requires `rank: rare` there.
 */
export const MOB_RANKS = ['normal', 'rare'] as const;
export const MobRankSchema = z.enum(MOB_RANKS);
export type MobRank = z.output<typeof MobRankSchema>;

export const MobSchema = z.strictObject({
  id: MobId,
  name_key: I18nKey,
  level: PositiveInt,
  /** M5: normal (default) or a named rare mob. */
  rank: MobRankSchema.default('normal'),
  appearance: MobAppearanceSchema,
  stats: CombatStatsSchema,
  ai: z
    .strictObject({
      type: z.enum(['passive', 'aggressive']),
      aggro_range: NonNegative,
      leash_range: Positive,
      /** M7 (ADR 0031): hit -> idle mobs of the same template within the radius join in. */
      pack_call: MobPackCallSchema.optional(),
      /** M7, M4.13: a short scare at low HP, once per fight (`MobFleeSchema`). */
      flee: MobFleeSchema.optional(),
      /**
       * M4.13 (docs/milestones/M4.13.md §2.4): "strong mob" leash. Beyond `leash_range` it gives up
       * at once, heals to full and ignores hits until it is home. Always true for `rank: rare`; set
       * it on elites and invasion mobs. Absent = an ordinary mob, which keeps its wounds.
       */
      leash_reset: z.boolean().optional(),
      /** R2.2: strolls this far from home (m) instead of `balance.ai.wander_radius_m`; 0 = stands still. */
      wander_m: NonNegative.max(20).optional(),
      /** R2.2: from the end of one of its skills until it begins the next (s), whatever their cooldowns say. */
      skill_gap_s: Positive.max(60).optional(),
    })
    .superRefine((ai, ctx) => {
      if (ai.leash_range < ai.aggro_range) {
        ctx.addIssue({
          code: 'custom',
          path: ['leash_range'],
          message: 'leash_range must be >= aggro_range',
        });
      }
    }),
  /** Rewards for the killer, stored for M4 (not applied in M3). */
  xp: NonNegativeInt,
  sp: NonNegativeInt,
  /** M5 (module `loot`): rolled when the mob dies; absent = the mob drops nothing. */
  drop_table: DropTableId.optional(),
  /** Seconds from the death of a mob until its replacement spawns (M3, module `spawn`). */
  respawn_s: Positive,
  /**
   * M7 (ADR 0031): skills the mob's AI may use on its enemy (target `enemy`, instant, checked by
   * content-build); mobs pay no MP and ignore `level_required`.
   */
  skills: z.array(SkillId).max(4).default([]),
  /**
   * M4.18 (docs/milestones/M4.18.md §2): grounds of `balance.hazards.grounds` this creature is at home on: its paths take
   * no way round them. Absent = it walks round like a player. No creature is ever hurt by the ground.
   */
  hazard_proof: z.array(z.string().min(1)).min(1).optional(),
  /** P3 (docs/milestones/T2.md §4.3): an open strong creature takes less damage the more fight it. Absent = always all of it. */
  fighters: MobFightersSchema.optional(),
});

/** M4.18: kinds of draughts, equal to `HOTBAR_DRAUGHT_KINDS` of @ronnage/protocol (a test compares them). */
export const DRAUGHT_KINDS = ['healing', 'mana'] as const;
export type DraughtKind = (typeof DRAUGHT_KINDS)[number];

export const ItemTypeSchema = z.enum(['weapon', 'armor', 'consumable', 'material']);
/**
 * Equipment slots (paper doll). M5: `right_hand` = weapon, `left_hand` = shield or focus (no
 * two-handed weapons in M5). Must equal `EQUIP_SLOTS` of @ronnage/protocol (content-build checks).
 */
export const EQUIP_SLOTS = [
  'right_hand',
  'left_hand',
  'head',
  'chest',
  'legs',
  'hands',
  'feet',
] as const;
export const EquipSlotSchema = z.enum(EQUIP_SLOTS);
/** Own grade ladder (F2 mechanic); `none` for starter gear. */
export const GradeSchema = z.enum(['none', 'bronze', 'silver', 'gold', 'platinum']);

/**
 * M5: rarity tiers (label colour `balance.ui.rarity_colors`, drop tables decide how often).
 * Ordered from the most common.
 */
export const RARITIES = ['common', 'uncommon', 'rare', 'epic'] as const;
export const RaritySchema = z.enum(RARITIES);
export type Rarity = z.output<typeof RaritySchema>;

/**
 * M5: inventory icon of an item. The client draws every id as its own simple SVG (no asset files,
 * `apps/client/src/ui/inventory/item-icons.ts`); unknown ids never reach the client because the
 * schema rejects them.
 */
export const ITEM_ICONS = [
  'sword',
  'cudgel',
  'mace',
  'staff',
  'shield',
  'focus',
  'helmet',
  'hood',
  'chest_heavy',
  'chest_light',
  'robe',
  'gloves',
  'boots',
  'legs',
  'potion_red',
  'potion_blue',
  'hide',
  'fang',
  'shell',
  'silk',
  'bone',
  'ore',
  'herb',
  'gem',
  'junk',
  // M6 (docs/milestones/M6-UI.md §16): shapes that tell the crafted and dropped tiers apart.
  'club',
  'axe',
  'hammer',
  'staff_leaf',
  'staff_rune',
  'shield_round',
  'shield_hide',
  'shield_crest',
  'focus_orb',
  'cap',
  'helm_full',
  'hood_fur',
  'chest_quilt',
  'boots_fur',
  'legs_hide',
  'potion_red_big',
  'potion_blue_big',
  'bread',
  'tea',
  'pelt',
  'fur',
  // M6.3
  'fish',
  // R2.2
  'scarf',
  // P2, P3: what the sea of Příliv I gives.
  'driftwood',
  'pearl',
  'ember_grain',
] as const;
export const ItemIconSchema = z.enum(ITEM_ICONS);
export type ItemIcon = z.output<typeof ItemIconSchema>;

/**
 * M5: stat bonuses of an equipped item, flat amounts added AFTER the attribute factors of
 * `derivePlayerStats` (`atk_speed_pct` multiplies the attack speed: +10 = 10 % faster). Summed over
 * all equipped items by `gearBonusOf` (@ronnage/shared). Every field optional, at least one set.
 */
export const ItemStatsSchema = z
  .strictObject({
    patk: NonNegativeInt.optional(),
    pdef: NonNegativeInt.optional(),
    matk: NonNegativeInt.optional(),
    mdef: NonNegativeInt.optional(),
    atk_speed_pct: z.number().int().min(-50).max(100).optional(),
    max_hp: NonNegativeInt.optional(),
    max_mp: NonNegativeInt.optional(),
  })
  .refine((stats) => Object.values(stats).some((v) => v !== undefined && v !== 0), {
    error: 'stats must set at least one non-zero bonus',
  });
export type ItemStats = z.output<typeof ItemStatsSchema>;

const EQUIPMENT_TYPES: ReadonlySet<string> = new Set(['weapon', 'armor']);

export const ItemSchema = z
  .strictObject({
    id: ItemId,
    name_key: I18nKey,
    /** M5: optional flavour line in the tooltip. */
    description_key: I18nKey.optional(),
    type: ItemTypeSchema,
    slot: EquipSlotSchema.optional(),
    grade: GradeSchema.default('none'),
    /** M5: label colour and drop rarity tier. */
    rarity: RaritySchema.default('common'),
    /** M5: inventory icon (procedural SVG on the client). */
    icon: ItemIconSchema,
    /**
     * M5: 3D model shown in the character's hand when equipped (an asset with a
     * `visuals.characters.gear` mount; content-build checks). Every item of the two hand slots has its own.
     */
    visual: AssetId.optional(),
    /** M6.5: family of clothes an armour piece is drawn as (`visuals.wardrobe`; content-build checks). */
    look: LookId.optional(),
    /**
     * P2: the cloth or the metal of `look` or `visual` in this colour instead of its own: another thing of the same shape (client only). Two things
     * in the hand may share a model only with different ones.
     */
    dye: HexColor.optional(),
    /** M5: equippable only by these classes; absent = every class. */
    classes: z.array(ClassId).min(1).optional(),
    /** M5: minimum character level to equip (or use). */
    req_level: PositiveInt.default(1),
    stats: ItemStatsSchema.optional(),
    /** What drinking or eating it does; every consumable has one but the candle of `branches.question`, which only the lamp takes. */
    use: z
      .strictObject({ kind: z.enum(['restore_hp', 'restore_mp']), amount: PositiveInt })
      .optional(),
    /**
     * M4.18 (docs/milestones/M4.18.md §8.3): it counts as a draught of this kind for the bar entry „the best draught I
     * carry“ (`bestDraught` of @ronnage/shared). Food and tea have none. Needs the matching `use` (content-build).
     */
    draught: z.enum(DRAUGHT_KINDS).optional(),
    /**
     * Base price in currency units: shops charge it times `price_factor` and pay the share
     * `balance.shop.sell_factor` of it (M6); 0 = nobody buys it.
     */
    price: NonNegativeInt,
    /** Stacks up to `balance.inventory.max_stack` (equipment never stacks). */
    stackable: z.boolean(),
    enchantable: z.boolean().default(false),
  })
  .superRefine((item, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    const equipment = EQUIPMENT_TYPES.has(item.type);
    if (equipment && !item.slot) issue('slot', `${item.type} must have a slot`);
    if (!equipment && item.slot) issue('slot', `only weapon/armor may have a slot`);
    if (!equipment && item.stats) issue('stats', `only weapon/armor may have stats`);
    if (!equipment && item.visual) issue('visual', `only weapon/armor may have a visual`);
    if (item.dye && !item.look && !item.visual) issue('dye', 'needs a look or a visual');
    if (item.look !== undefined && !(WEAR_SLOTS as readonly unknown[]).includes(item.slot)) {
      issue('look', `only armor worn on ${WEAR_SLOTS.join(', ')} may have a look`);
    }
    if (!equipment && item.classes) issue('classes', `only weapon/armor may be class-bound`);
    if (equipment && item.stackable) issue('stackable', `${item.type} must not be stackable`);
    if (!equipment && item.enchantable) issue('enchantable', `only weapon/armor are enchantable`);
    if (item.type === 'weapon' && item.slot && item.slot !== 'right_hand') {
      issue('slot', 'a weapon goes to right_hand (shields and foci are armor in left_hand)');
    }
    // A consumable without `use` is only the candle of the old lamp (R3, content-build `checkBranches`).
    if (item.type !== 'consumable' && item.use) issue('use', 'only consumables may define use');
  });

// M7 (ADR 0031): the skill schema moved to ./skills.ts (effect union, flat records, no ranks).

/** Reports an issue on `max` when `min > max`. */
function minNotAboveMax(value: { min: number; max: number }, ctx: z.RefinementCtx) {
  if (value.min > value.max) {
    ctx.addIssue({ code: 'custom', path: ['max'], message: 'max must be >= min' });
  }
}

export const DropEntrySchema = z
  .strictObject({
    item: ItemId,
    min: PositiveInt,
    max: PositiveInt,
    /** Relative weight inside its group (one entry is picked per successful group roll). */
    weight: PositiveInt,
  })
  .superRefine(minNotAboveMax);

export const DropTableSchema = z.strictObject({
  id: DropTableId,
  currency: z
    .strictObject({ min: NonNegativeInt, max: NonNegativeInt, chance: Probability })
    .superRefine(minNotAboveMax)
    .optional(),
  /** Each group rolls independently with `chance`. */
  groups: z.array(z.strictObject({ chance: Probability, items: z.array(DropEntrySchema).min(1) })),
});

/**
 * One mob spawn of a zone (M3). `area` names a `mob_area` rectangle of the zone's map (content-build
 * checks it exists); the circle form (`center` + `radius`) is for zones without a map (tests).
 * `count` mobs live in the spawn at once; each respawns `respawn_s` after its death.
 */
/**
 * M5 (docs/milestones/M5.md §5.2): each time a slot of the spawn (re)spawns, the `rare.mob` template
 * appears instead of `mob` with probability `chance` (a named rare mob, `rank: rare`).
 */
export const RareSpawnSchema = z.strictObject({
  mob: MobId,
  chance: Probability,
  /**
   * M4.18 (docs/milestones/M4.18.md §4): a hunter whose quest wants this mob meets it at the latest after this many
   * ordinary kills on the ground of the spawn. Absent = by chance only. Required (content-build) where a `rare_hunt`
   * quest asks for the mob.
   */
  after: PositiveInt.optional(),
  /**
   * The rare mob lives here instead of among the ordinary ones: a corner beyond its aggro range, so that they can be hunted
   * without waking it. It takes no place of theirs, and at most one comes by chance. Absent = in the area of the spawn.
   */
  lair: z.strictObject({ center: Vec2, radius: NonNegative }).optional(),
});
export type RareSpawn = z.output<typeof RareSpawnSchema>;

export const ZoneSpawnSchema = z.union([
  z.strictObject({
    mob: MobId,
    count: PositiveInt,
    area: z.string().min(1),
    rare: RareSpawnSchema.optional(),
    phase: SpawnPhaseSchema.optional(),
  }),
  z.strictObject({
    mob: MobId,
    count: PositiveInt,
    center: Vec2,
    radius: NonNegative,
    rare: RareSpawnSchema.optional(),
    phase: SpawnPhaseSchema.optional(),
  }),
]);
export type ZoneSpawn = z.output<typeof ZoneSpawnSchema>;

/**
 * M4.5: kinds of named zone areas. `town` = safe settlement (compass/map landmark, no level
 * range), `wild` = hunting ground with a recommended level range, `landmark` = small named place
 * (ford, bridge, ruin) inside or between the others.
 */
export const ZONE_AREA_KINDS = ['town', 'wild', 'landmark'] as const;
export const ZoneAreaKindSchema = z.enum(ZONE_AREA_KINDS);
export type ZoneAreaKind = z.output<typeof ZoneAreaKindSchema>;

/**
 * M4.5: a named area of a zone (area banner, map labels, compass town marker). Axis-aligned
 * rectangle in metres (`x`/`z` = north-west corner). Areas may overlap: the FIRST area in list
 * order that contains a point wins (`areaAt` in @ronnage/shared), so list small landmarks before
 * the large areas around them. A point in no area belongs to the zone itself (no banner).
 */
export const ZoneAreaSchema = z
  .strictObject({
    /** snake_case, unique within the zone (client fog/pin storage and tests refer to it). */
    id: z.string().regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must be snake_case'),
    name_key: I18nKey,
    kind: ZoneAreaKindSchema,
    /** Recommended character levels (wild areas; town and landmarks usually have none). */
    level_range: z
      .strictObject({ min: PositiveInt, max: PositiveInt })
      .refine((range) => range.min <= range.max, { error: 'min must be <= max', path: ['max'] })
      .optional(),
    rect: z.strictObject({ x: z.number(), z: z.number(), width: Positive, depth: Positive }),
    /** M6.2: one-time discovery with XP on the first entry (hidden places), see world.ts. */
    discover: AreaDiscoverSchema.optional(),
    /** M6.2: viewpoint camera move on the first entry (client), see world.ts. */
    vista: AreaVistaSchema.optional(),
    /**
     * H1: a place on a rock. Whoever stands in `from` (and not yet in `rect`) is led to this point first, where the way up begins, not straight into the cliff.
     * Client: tracker, compass and maps of a quest. Both sides: how far the way from a waystone in `rect` is (`metresFromStone` of @ronnage/shared).
     */
    way_in: z
      .strictObject({
        x: z.number(),
        z: z.number(),
        from: z.strictObject({ x: z.number(), z: z.number(), width: Positive, depth: Positive }),
      })
      .optional(),
  })
  .superRefine((area, ctx) => {
    if (area.kind === 'town' && area.level_range) {
      ctx.addIssue({ code: 'custom', path: ['level_range'], message: 'a town has no level range' });
    }
    if (area.kind === 'town' && (area.discover || area.vista)) {
      ctx.addIssue({ code: 'custom', path: ['kind'], message: 'a town is never a discovery' });
    }
  });
export type ZoneArea = z.output<typeof ZoneAreaSchema>;

export const ZoneSchema = z
  .strictObject({
    id: ZoneId,
    name_key: I18nKey,
    /**
     * Compiled Tiled map (`map.<name>` = content/maps/<name>.tmj, ADR 0007). Without a map the
     * whole zone rectangle is walkable (test zones).
     */
    map: MapId.optional(),
    /** Zone extent in metres; coordinates run from (0, 0) to (width, depth). */
    size: z.strictObject({
      width: Positive.max(MAX_ZONE_EXTENT_M),
      depth: Positive.max(MAX_ZONE_EXTENT_M),
    }),
    spawn_point: Vec2,
    /** Mob spawns (M3, module `spawn`): a named map area or a circle (zones without a map). */
    spawns: z.array(ZoneSpawnSchema),
    /** M6 (ADR 0049): the people of the zone, see npcs.ts. */
    npcs: z.array(NpcPlacementSchema).default([]),
    /** M4.5: named areas (banner, map, compass); first match wins, see `ZoneAreaSchema`. */
    areas: z.array(ZoneAreaSchema).default([]),
    /**
     * M6.2 (ADR 0040): waystones of the zone (discovery + fast travel), see world.ts. Optional
     * (not defaulted) so zone fixtures of other milestones stay valid; absent = none.
     */
    waystones: z.array(WaystoneSchema).optional(),
    /** M6.2: where dead characters return (nearest discovered), see world.ts; absent = none. */
    respawn_points: z.array(RespawnPointSchema).optional(),
    /** R2.4: ways through the zone no feet can walk, see portals.ts; absent = none. */
    portals: z.array(PortalSchema).max(PORTAL_LIMITS.maxPerZone).optional(),
    /** P1 (ADR 0095): the sea comes and goes, see tide.ts; absent = it stands still. */
    tide: ZoneTideSchema.optional(),
    /** P3: lamps anybody may light, see lamps.ts; absent = none. */
    lamps: z.array(ZoneLampsSchema).max(LAMP_LIMITS.maxGroups).optional(),
  })
  .superRefine((zone, ctx) => {
    const inside = (point: Vec2, path: PropertyKey[]) => {
      const { width, depth } = zone.size;
      if (point.x < 0 || point.x > width || point.z < 0 || point.z > depth) {
        ctx.addIssue({
          code: 'custom',
          path,
          message: `must lie inside the zone (0..${width}, 0..${depth})`,
        });
      }
    };
    inside(zone.spawn_point, ['spawn_point']);
    zone.spawns.forEach((spawn, i) => {
      if ('center' in spawn) inside(spawn.center, ['spawns', i, 'center']);
    });
    zone.npcs.forEach((npc, i) => inside({ x: npc.x, z: npc.z }, ['npcs', i]));
    const areaIds = new Set<string>();
    zone.areas.forEach((area, i) => {
      if (areaIds.has(area.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['areas', i, 'id'],
          message: `duplicate area id "${area.id}"`,
        });
      }
      areaIds.add(area.id);
      const { x, z: rz, width, depth } = area.rect;
      inside({ x, z: rz }, ['areas', i, 'rect']);
      inside({ x: x + width, z: rz + depth }, ['areas', i, 'rect']);
    });
    // M6.2: waystone and respawn point ids are unique and refer to each other / to areas.
    const waystones = zone.waystones ?? [];
    const stoneIds = new Set<string>();
    waystones.forEach((stone, i) => {
      if (stoneIds.has(stone.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['waystones', i, 'id'],
          message: `duplicate waystone id "${stone.id}"`,
        });
      }
      stoneIds.add(stone.id);
      inside({ x: stone.x, z: stone.z }, ['waystones', i]);
    });
    if (waystones.length > 0 && !waystones.some((stone) => stone.known_by_default)) {
      ctx.addIssue({
        code: 'custom',
        path: ['waystones'],
        message: 'at least one waystone must be known_by_default',
      });
    }
    // R2.4: `travel_state.to` names a stone or a portal.
    const portalIds = new Set<string>();
    (zone.portals ?? []).forEach((portal, i) => {
      if (portalIds.has(portal.id) || stoneIds.has(portal.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['portals', i, 'id'],
          message: `duplicate id "${portal.id}" (portals and waystones share them)`,
        });
      }
      portalIds.add(portal.id);
      inside(portal.at, ['portals', i, 'at']);
      inside(portal.arrive, ['portals', i, 'arrive']);
    });
    const lines = [
      ...(zone.tide?.gullies ?? []).map(({ line }, i) => ({ line, path: ['gullies', i, 'line'] })),
      ...(zone.tide?.chain ? [{ line: zone.tide.chain.line, path: ['chain', 'line'] }] : []),
    ];
    for (const { line, path } of lines)
      line.forEach(([x, z], i) => inside({ x, z }, ['tide', ...path, i]));
    // P1: all of them share `character_discovery.ref_id`, and an older server reads a find as a landmark.
    const finds = zone.tide?.finds;
    finds?.ids.forEach((id, i) => {
      if (!areaIds.has(id) && !stoneIds.has(id)) return;
      ctx.addIssue({
        code: 'custom',
        path: ['tide', 'finds', 'ids', i],
        message: `"${id}" is an area or a waystone already`,
      });
    });
    finds?.places.forEach((place, i) => inside(place, ['tide', 'finds', 'places', i]));
    if (finds) inside(finds.shelf, ['tide', 'finds', 'shelf']);
    const pointIds = new Set<string>();
    (zone.respawn_points ?? []).forEach((point, i) => {
      if (pointIds.has(point.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['respawn_points', i, 'id'],
          message: `duplicate respawn point id "${point.id}"`,
        });
      }
      pointIds.add(point.id);
      inside(point.point, ['respawn_points', i, 'point']);
      if (!stoneIds.has(point.waystone)) {
        ctx.addIssue({
          code: 'custom',
          path: ['respawn_points', i, 'waystone'],
          message: `unknown waystone "${point.waystone}"`,
        });
      }
      const area = zone.areas.find((candidate) => candidate.id === point.area);
      if (!area || area.kind !== 'town') {
        ctx.addIssue({
          code: 'custom',
          path: ['respawn_points', i, 'area'],
          message: `"${point.area}" is not a town area of the zone`,
        });
      }
    });
  });

export const BaseAttributesSchema = z.strictObject({
  str: PositiveInt,
  dex: PositiveInt,
  con: PositiveInt,
  int: PositiveInt,
  wis: PositiveInt,
  will: PositiveInt,
});

/** Per-level growth of the base combat numbers of a class (M4). */
export const ClassGrowthSchema = z.strictObject({
  patk: NonNegative,
  pdef: NonNegative,
  matk: NonNegative,
  mdef: NonNegative,
});

export const ClassSchema = z.strictObject({
  id: ClassId,
  name_key: I18nKey,
  /** One-sentence description shown on the character creation screen. */
  description_key: I18nKey,
  /**
   * Visuals (M4.3): colour (nameplate, UI, procedural fallback), outfit, gear, attack clip and the
   * default customisation (content/appearance.yaml slots).
   */
  appearance: ClassAppearanceSchema,
  attributes: BaseAttributesSchema,
  base_hp: PositiveInt,
  base_mp: NonNegativeInt,
  hp_per_level: NonNegative,
  mp_per_level: NonNegative,
  /**
   * Base combat numbers of a level-1 character with neutral attributes (M3/M4). The final numbers
   * come from `derivePlayerStats` in @ronnage/shared (attributes, level, `growth`, balance
   * `stats`); the sim reads them only through the `vitals.combat_stats` component.
   */
  combat: z.strictObject({
    patk: NonNegative,
    pdef: NonNegative,
    /** Magic attack / defence (M4: shown in the stats panel; used by skills later). */
    matk: NonNegative,
    mdef: NonNegative,
    /** Attacks per second. */
    atk_speed: Positive,
    /** Auto-attack reach in metres. */
    attack_range: Positive,
  }),
  /** Added to the `combat` base numbers for every level above 1 (M4, before attribute factors). */
  growth: ClassGrowthSchema,
  starting_zone: ZoneId,
  starting_items: z.array(ItemId).default([]),
  /**
   * M7 (ADR 0031): skills of the class in skill book order. A skill is known from its
   * `level_required`. The first five fill the default bar; those behind them go to the bar by themselves
   * in this order when they are learned (R2.1), so a new skill is always added at the end. A new class with
   * its own skills needs only YAML.
   */
  skills: z.array(SkillId).max(12).default([]),
  /**
   * Round buttons under the right thumb of a touch screen (docs/modules/client-touch.md): for each of the three places the
   * skills of the class in the order they are wanted there, the first known one lies there until the player chooses another.
   * Absent = the first skills of the book.
   */
  thumb: z.array(z.array(SkillId).min(1).max(4)).max(3).optional(),
});

export const CharacterRulesSchema = z
  .strictObject({
    /** Characters per account (MVP: 1). */
    max_per_account: PositiveInt,
    /** Name length in letters (Unicode code points after NFC). */
    name: z.strictObject({ min_length: PositiveInt, max_length: PositiveInt }),
    /**
     * Forbidden names, compared case-insensitively and without diacritics (`spravce` also blocks
     * "Správce"). Write them lower-case without diacritics.
     */
    reserved_names: z.array(z.string().regex(/^[a-z]+$/, 'lower-case a-z only')).default([]),
    /** Words of the staff: no new name may begin with one („SpravceHry“, „GMPetr“). Written like `reserved_names`. */
    reserved_beginnings: z.array(z.string().regex(/^[a-z]{2,}$/, 'lower-case a-z only')).optional(),
  })
  .superRefine((rules, ctx) => {
    if (rules.name.max_length < rules.name.min_length) {
      ctx.addIssue({
        code: 'custom',
        path: ['name', 'max_length'],
        message: 'name.max_length must be >= name.min_length',
      });
    }
  });

/** Movement rules (M2, module `movement`). See content/balance.yaml for the meaning of each value. */
export const MovementRulesSchema = z.strictObject({
  /** Walking speed of player characters in m/s (mobs get their own speed in M3). */
  player_speed_mps: Positive,
  /** Straight-line limit from the current position to a `move_to` target (m). */
  max_target_distance_m: Positive,
  /**
   * Longest path one movement walks (m). M4.2 (ADR 0012): a player's `move_to` whose shortest
   * path is longer is cut to its first `max_path_length_m` metres (`partial`), as long as the
   * path is at most `max_detour_path_length_m`; game systems (combat, AI) never get partial paths.
   */
  max_path_length_m: Positive,
  /**
   * M4.2 (ADR 0012): A* length bound of a player's `move_to` (m, >= `max_path_length_m`, checked
   * by content-build). Paths up to this long are found and walked partially; longer detours are
   * refused as `detour`. Straight-line distance stays limited by `max_target_distance_m`.
   */
  max_detour_path_length_m: Positive,
  /** A blocked target snaps to the nearest walkable cell within this radius (m); 0 = no snapping. */
  snap_radius_m: NonNegative,
  /**
   * H1 (module `presence`): a character saved where the land is closed now (a new wall) wakes on the nearest open cell within this
   * radius that one reaches on foot from the spawn point; absent or 0 = at the spawn point.
   */
  saved_place_radius_m: NonNegative.optional(),
  /**
   * Hard cap of A* node expansions for one search (safety net). content:check requires it to cover
   * the whole area a search bounded by max(`max_path_length_m`, `max_detour_path_length_m`) can
   * touch (`pathSearchAreaCells`), so reaching it means the path is too long (`detour`, M4.2). It is
   * also each actor's full search credit.
   */
  max_search_nodes: PositiveInt,
  /** Per-actor search credit refill in A* nodes per second (capacity = `max_search_nodes`). */
  search_credit_per_s: Positive,
  /**
   * Zone backstop: A* node expansions per tick over all searches. Once used up, every further
   * search that tick may expand at most `search_nodes_when_busy` nodes (then `busy`).
   */
  search_budget_per_tick: PositiveInt,
  /** Expansions every search may still use when the zone's tick budget is used up. */
  search_nodes_when_busy: PositiveInt,
  /** Most waypoints a smoothed path may have (<= protocol `maxPathPoints`, checked by content-build). */
  max_waypoints: z.number().int().min(2),
  /**
   * M4.5 (ADR 0016, module `locomotion`): running speed = `player_speed_mps x run_factor`
   * (1 = running disabled). Upper bound 2 keeps the per-tick step far below a nav cell row.
   */
  run_factor: z.number().min(1).max(2),
  /**
   * M4.5: running is suppressed for this many seconds after the character's last swing or hit
   * (dealt or taken, misses count); 0 = never suppressed.
   */
  run_combat_lockout_s: NonNegative,
  /**
   * M4.6 (ADR 0022, module `movement`): a keyboard steering intent (`steer`) that was not repeated
   * for this long stops the character (`steer_ack.ended = 'expired'`). The client heartbeat is
   * 200 ms (protocol `STEER_HEARTBEAT_MS`), so 0.6 s survives two lost heartbeats; shorter values
   * stop characters on Wi-Fi.
   */
  steer_timeout_s: z.number().min(0.3).max(2),
  /**
   * M4.15 (ADR 0048, docs/milestones/M4.15.md §7): long walks. A player's `move_to` that one exact
   * search does not cover follows a coarse route (tiles of `tile_m`, built once per zone) and is
   * refined leg by leg while the character walks. Optional (no format bump): absent = the limits
   * above are the whole story (`too_far`, `partial`, `detour` as before M4.15). Mobs, the combat
   * approach and the loot approach never use it.
   */
  route: z
    .strictObject({
      /** Edge of a coarse tile (m); a multiple of the 0.5 m nav cell. */
      tile_m: z.number().min(4).max(32).multipleOf(0.5),
      /** A click whose coarse route is at most this long (m) is answered by one exact path. */
      direct_length_m: Positive,
      /** Longest route (m); a longer one is refused as `too_far`. */
      max_length_m: Positive,
      /** Shortest planned leg (m) and how many seconds of walking a leg covers when that is more. */
      leg_min_m: Positive,
      leg_s: Positive,
      /** The next leg is planned when this much of the current one is left (m, or seconds). */
      refill_min_m: Positive,
      refill_s: Positive,
      /** The next leg starts this far ahead of the character on the current one (m): no kink at joins. */
      overlap_m: Positive,
    })
    .refine((route) => route.refill_min_m * 1.5 <= route.leg_min_m, {
      error: 'refill_min_m must be at most two thirds of leg_min_m',
    })
    .refine((route) => route.refill_s * 1.5 <= route.leg_s, {
      error: 'refill_s must be at most two thirds of leg_s',
    })
    .refine((route) => route.max_length_m >= route.direct_length_m, {
      error: 'max_length_m must be at least direct_length_m',
    })
    .optional(),
});

/** Combat constants (M3, module `combat`, formulas in @ronnage/shared `resolveAttack`). */
export const CombatRulesSchema = z.strictObject({
  /** Extra reach allowed on top of the attack range when validating a swing (m). */
  range_tolerance_m: NonNegative,
  /** Chance that a swing misses (0..1). */
  miss_chance: Probability,
  /** Chance that a hit is critical (0..1). */
  crit_chance: Probability,
  /** Damage multiplier of a critical hit. */
  crit_multiplier: z.number().min(1),
  /** Damage varies uniformly by +-this fraction (0.15 = +-15 %). */
  damage_variance: z.number().min(0).max(0.9),
  /** Defence softening: damage = patk * K / (K + pdef). */
  defense_constant: Positive,
  /** Every hit deals at least this much (after rounding). */
  min_damage: PositiveInt,
  /** An approach stops this far inside the attack range (m). */
  approach_margin_m: NonNegative,
  /** `target` / `attack` refuse entities farther than this; an attack is lost beyond it (m). */
  max_target_distance_m: Positive,
  /** Chasing a moving target re-plans the path at most this often (ms) ... */
  repath_interval_ms: PositiveInt,
  /** ... and only once the target moved this far from the last goal (m). */
  repath_min_shift_m: NonNegative,
  /** Longest approach path (m); farther targets are lost. */
  max_chase_path_m: Positive,
  /**
   * A player who leaves in combat (own hit dealt/taken within `regen.out_of_combat_s`, or the
   * target of an auto-attack) stays in the world until out of combat or dead, at most this long
   * (s; server, ADR 0009 §combat logout).
   */
  logout_linger_max_s: NonNegative,
});

/** HP/MP regeneration out of combat (M3, module `vitals`). */
export const RegenRulesSchema = z.strictObject({
  /** No hit dealt or received for this long = out of combat (s). */
  out_of_combat_s: NonNegative,
  /**
   * Players only: the fight (with it `movement.run_combat_lockout_s`) is over this long after the last hit already, when
   * nothing alive fights on (`isFightOver` of the sim module `vitals`). Absent = always the full times.
   */
  fight_over_s: NonNegative.optional(),
  /** Share of max HP / MP regained per second out of combat. */
  player_hp_pct_per_s: z.number().min(0).max(1),
  player_mp_pct_per_s: z.number().min(0).max(1),
  mob_hp_pct_per_s: z.number().min(0).max(1),
  /**
   * M4.8 (ADR 0025): multiplier of the player HP and MP regeneration while the character sits
   * (`rest` module, `vitals.RegenFactor`). 1 = sitting gives no bonus. Range 1-10.
   */
  sit_factor: z.number().min(1).max(10),
});

/** Mob spawning (M3, module `spawn`). */
export const SpawnRulesSchema = z.strictObject({
  /** A dead mob's corpse stays visible this long before its entity is removed (s). */
  corpse_s: NonNegative,
  /** Random points tried to find a walkable spawn spot before falling back to the nearest one. */
  spawn_attempts: PositiveInt,
  /** M4.18: a rare mob a hunter called comes this long after the kill that called it (s). */
  rare_arrival_s: NonNegative.optional(),
});

/**
 * M4.13 (docs/milestones/M4.13.md §2.3): how long an ordinary mob (not `leash_reset`, not rare)
 * follows a fight. Beyond its `leash_range` it keeps chasing while an enemy hit it within the last
 * `provoked_s` seconds, but never farther than `leash_range` × `max_leash_factor` from home. It
 * evades (heals to full, ignores hits until home) when it gives up on an enemy at least
 * `evade_level_gap` levels below it that it could not strike for `evade_after_s` seconds.
 */
export const AiChaseRulesSchema = z.strictObject({
  provoked_s: NonNegative.max(30),
  max_leash_factor: z.number().min(1).max(3),
  evade_after_s: NonNegative.max(30),
  evade_level_gap: PositiveInt,
});

/** Mob behaviour (M3, module `ai`). */
export const AiRulesSchema = z.strictObject({
  /** Each mob decides (aggro scan, leash, wander) at most this often (ms). */
  think_interval_ms: PositiveInt,
  /** Idle mobs wander within this distance of their home point (m). */
  wander_radius_m: NonNegative,
  /** Pause between two wander walks (s). */
  wander_pause_s: z
    .strictObject({ min: NonNegative, max: NonNegative })
    .refine((range) => range.min <= range.max, { error: 'min must be <= max', path: ['max'] }),
  /** Wandering speed as a share of the mob's move_speed. */
  wander_speed_factor: z.number().positive().max(1),
  /** M4.13: the chase limits of ordinary mobs. */
  chase: AiChaseRulesSchema,
  /** M6.2 (optional): idle mobs far from every player think rarely, see world.ts. */
  dormancy: AiDormancySchema.optional(),
});

/** Area of interest (M2, module `aoi`): what each player receives from the server. */
export const AoiRulesSchema = z
  .strictObject({
    /** Edge of one square AOI cell in metres. */
    cell_size_m: Positive,
    /** Observers see cells within this Chebyshev radius (1 = own cell + 8 neighbours). */
    radius_cells: PositiveInt,
    /** An entity changes cell only after crossing the border by this much (m), against flicker. */
    hysteresis_m: NonNegative,
  })
  .superRefine((aoi, ctx) => {
    if (aoi.hysteresis_m >= aoi.cell_size_m / 2) {
      ctx.addIssue({
        code: 'custom',
        path: ['hysteresis_m'],
        message: 'hysteresis_m must be < cell_size_m / 2',
      });
    }
  });

/**
 * Levels and experience (M4, module `progression`). `xp_to_next[L - 1]` = XP needed to advance
 * from level L to L + 1 (L = 1..max_level - 1), generated with `xpToNext(L, xp_curve)` and stored
 * as data; content-build checks the length (`xp_curve.max_level - 1`) and that it increases.
 */
export const ProgressionRulesSchema = z.strictObject({
  xp_to_next: z.array(PositiveInt).min(1),
  /**
   * XP/SP from a mob that is much lower than the killer: factor 1 while `player - mob <=
   * free_levels`, then `1 - penalty_per_level * (diff - free_levels)`, never below `min_factor`.
   * Higher mobs give no bonus.
   */
  level_diff_xp: z.strictObject({
    free_levels: NonNegativeInt,
    penalty_per_level: z.number().min(0).max(1),
    min_factor: z.number().min(0).max(1),
  }),
  /** Share of the current level's `xp_to_next` lost on death (never below 0 XP, no level loss). */
  death_xp_penalty_pct: z.number().min(0).max(1),
});

/**
 * Derived player stats (M4, `derivePlayerStats` in @ronnage/shared). Each attribute point above
 * (or below) `attribute_base` changes the stat by the given share: factor = 1 + (attr - base) * k.
 */
export const StatRulesSchema = z.strictObject({
  attribute_base: PositiveInt,
  /** CON -> max HP, WILL -> max MP. */
  hp_per_con: NonNegative,
  mp_per_will: NonNegative,
  /** STR -> patk, CON -> pdef, INT -> matk, WILL -> mdef. */
  patk_per_str: NonNegative,
  pdef_per_con: NonNegative,
  matk_per_int: NonNegative,
  mdef_per_will: NonNegative,
  /** DEX -> attack speed. */
  atk_speed_per_dex: NonNegative,
  /** Floor of the derived attack speed (attacks/s), keeps 1 / atkSpeed finite. */
  min_atk_speed: Positive,
  /** crit chance = clamp(combat.crit_chance + (dex - base) * crit_per_dex, 0, crit_max). */
  crit_per_dex: NonNegative,
  crit_max: z.number().min(0).max(1),
});

/**
 * M4.5: difficulty colour ("con") bands of a mob relative to the viewing player, by
 * `mob.level - player.level` (`conBand` in @ronnage/shared): `<= trivial_max` trivial (grey),
 * `<= easy_max` easy (green), `<= even_max` even (white), `<= hard_max` hard (orange), above
 * deadly (red). The client shows the band as colour AND shape (accessibility).
 */
export const CON_BANDS = ['trivial', 'easy', 'even', 'hard', 'deadly'] as const;
export type ConBand = (typeof CON_BANDS)[number];

export const ConBandRulesSchema = z
  .strictObject({
    trivial_max: z.number().int(),
    easy_max: z.number().int(),
    even_max: z.number().int(),
    hard_max: z.number().int(),
  })
  .superRefine((bands, ctx) => {
    const order = ['trivial_max', 'easy_max', 'even_max', 'hard_max'] as const;
    for (let i = 1; i < order.length; i++) {
      const key = order[i] as (typeof order)[number];
      const previous = order[i - 1] as (typeof order)[number];
      if (bands[key] <= bands[previous]) {
        ctx.addIssue({ code: 'custom', path: [key], message: `must be > ${previous}` });
      }
    }
  });

/** M4.5: presentation rules shared by server-side tools and the client build (`balance.ui`). */
export const UiRulesSchema = z.strictObject({
  con_bands: ConBandRulesSchema,
  /** M5: label / tooltip colour of each rarity tier (loot labels, inventory, chat Deník). */
  rarity_colors: z.strictObject({
    common: HexColor,
    uncommon: HexColor,
    rare: HexColor,
    epic: HexColor,
  }),
  /** M5: nameplate colour of named rare mobs (shown together with a star marker). */
  rare_mob_color: HexColor,
  /**
   * M5.1 (optional, additive): nameplate colour of town invasion mobs (`MobState.eventMob`);
   * absent = `rare_mob_color`.
   */
  event_mob_color: HexColor.optional(),
  /**
   * M4.10 (client presentation): ground drops within this distance of the own character always show
   * a short label (name × quantity); farther ones only while `Alt` is held (m).
   */
  loot_label_radius_m: Positive,
});

/** M5: inventory rules (modules `inventory`, server InventoryService). */
export const InventoryRulesSchema = z.strictObject({
  /** Bag slots per character (`bag:0` .. `bag:<slots-1>`; protocol cap `INVENTORY_LIMITS.maxBagSlots`). */
  slots: PositiveInt,
  /** Largest stack of a stackable item (protocol cap `PROTOCOL_LIMITS.maxQty`). */
  max_stack: PositiveInt,
  /** Seconds between two uses of consumables (shared by all consumables). */
  use_cooldown_s: NonNegative,
});

/** M5: ground loot (module `loot`, docs/milestones/M5.md §4.3). */
export const LootRulesSchema = z.strictObject({
  /** The top damage dealer owns a drop this long; after that anybody may pick it up (s). */
  protect_s: NonNegative,
  /** A drop nobody picked up disappears this long after it fell (s, > protect_s). */
  despawn_s: Positive,
  /** A character picks a drop up within this distance (m, centre to drop). */
  pickup_range_m: Positive,
  /** A farther drop up to this distance is walked to first (like an attack approach), else refused. */
  approach_max_m: Positive,
  /** `loot_pickup_nearest` looks for pickable drops within this radius (m). */
  nearest_radius_m: Positive,
  /** Several drops of one kill are spread on a golden-angle spiral of this radius (m). */
  scatter_radius_m: NonNegative,
  /** Zone safety cap: beyond it the oldest unclaimed drop is removed first (`evicted`). */
  max_ground_items: PositiveInt,
  /**
   * M4.10 (ADR 0035): a living character with automatic pickup on (the default, C->S
   * `set_auto_loot`) picks up every drop it may take within this distance (m, centre to drop)
   * without walking. content-build: `pickup_range_m <= auto_pickup_radius_m <= nearest_radius_m`.
   */
  auto_pickup_radius_m: Positive,
  /**
   * M4.10: the last this many seconds before `despawn_s` the drop is flagged `expiring` (state) so
   * the client fades it. content-build: `< despawn_s`.
   */
  expiry_warning_s: NonNegative,
});

/**
 * M4.18 (docs/milestones/M4.18.md §2, ADR 0070): ground that hurts players (module `hazards`). Keyed by ground type of the
 * map; the key is the id of the hazard (texts `hazard.<id>.*`). Later attacks on the ground reuse the same rules.
 */
export const HazardGroundSchema = z.strictObject({
  /** Share of the maximum HP per second of contact (0.07 = 7 %). */
  hp_pct_per_s: z.number().gt(0).max(0.5),
  /**
   * What one metre through it counts as in the path search, in metres of ordinary ground on top of its own: a click goes
   * round when the detour is shorter than that. Never a wall.
   */
  path_cost_m: NonNegative.max(50),
});
export type HazardGround = z.output<typeof HazardGroundSchema>;
export const HazardRulesSchema = z.strictObject({
  /** Time between two burns (ms): the first contact burns at once, leaving and coming back never sooner. */
  interval_ms: PositiveInt,
  /** `hazard_state` ends this long after the last contact (ms). */
  release_ms: PositiveInt,
  /** No regeneration for this long after a burn (s). A burn is no fight: no `CombatClock`. */
  regen_pause_s: NonNegative,
  /** A character that enters, returns or lands on such ground is safe until it moves, at most this long (s). */
  grace_s: Positive,
  grounds: z.partialRecord(GroundTypeSchema, HazardGroundSchema),
});
export type HazardRules = z.output<typeof HazardRulesSchema>;

/** V3 (ADR 0097): most steps a buckle can have; the wire and the table `character_buckle` allow the same (content-build test). */
export const BUCKLE_MAX_STEPS = 9;

/** What one step of one buckle costs, the same at every place. */
export const BucklePriceSchema = z.strictObject({ gold: PositiveInt, grains: PositiveInt });

/**
 * `balance.buckles` (V3, ADR 0097): a buckle for every place of the paper doll. It belongs to the character and the place, never to the piece that is worn
 * there. Certain, without luck.
 */
export const BuckleRulesSchema = z
  .strictObject({
    /** False: nobody has a buckle, nobody sells one, and steps that are stored add nothing. */
    enabled: z.boolean(),
    /** Below it nobody may have one tempered, so nobody can dress a beginner with them. */
    min_level: PositiveInt,
    /** The stackable thing a step costs beside gold. */
    grain: ItemId,
    /** Prices in order: the first is step I. */
    steps: z.array(BucklePriceSchema).min(1).max(BUCKLE_MAX_STEPS),
    /** Class → place → what each step ADDS to the one before, as many entries as `steps`. */
    bonus: z.record(ClassId, z.record(EquipSlotSchema, z.array(ItemStatsSchema))),
  })
  .superRefine(({ steps, bonus }, ctx) => {
    for (const [classId, places] of Object.entries(bonus))
      for (const [slot, added] of Object.entries(places))
        if (added.length !== steps.length)
          ctx.addIssue({
            code: 'custom',
            path: ['bonus', classId, slot],
            message: `needs one entry for each of the ${steps.length} steps`,
          });
  });
export type BucklePrice = z.output<typeof BucklePriceSchema>;
export type BuckleRules = z.output<typeof BuckleRulesSchema>;

/** content/balance.yaml: tunable constants used by @ronnage/shared formulas and the sim. */
export const BalanceSchema = z.strictObject({
  /** xp_to_next(L) = round(base * L^exponent), levels 1..max_level. */
  xp_curve: z.strictObject({
    base: Positive,
    exponent: Positive,
    max_level: z.number().int().min(2),
  }),
  /** M5: bag size, stack size and consumable cooldown. */
  inventory: InventoryRulesSchema,
  /** M5: ground loot rules (protection, despawn, pickup range). */
  loot: LootRulesSchema,
  /** M6 (ADR 0049): distances of a conversation with an NPC. */
  npc: NpcRulesSchema,
  /** M6 (ADR 0050): sale prices, purchase and buy-back limits. */
  shop: ShopRulesSchema,
  /** The single in-game currency (MVP): dropped by mobs, used by shops. */
  currency: z.strictObject({ id: CurrencyId, name_key: I18nKey }),
  /** Character creation rules (M1). Name validation: `validateCharacterName` in @ronnage/shared. */
  character: CharacterRulesSchema,
  /** Movement and pathfinding limits (M2). */
  movement: MovementRulesSchema,
  /** Area of interest grid (M2). */
  aoi: AoiRulesSchema,
  /** Combat constants (M3). */
  combat: CombatRulesSchema,
  /** Out-of-combat regeneration (M3). */
  regen: RegenRulesSchema,
  /** Mob spawning (M3). */
  spawn: SpawnRulesSchema,
  /** Mob AI (M3). */
  ai: AiRulesSchema,
  /** XP table, level-difference modifier, death penalty (M4). */
  progression: ProgressionRulesSchema,
  /** Attribute factors of derived player stats (M4). */
  stats: StatRulesSchema,
  /** Difficulty colour bands (M4.5; client nameplates, minimap, target frame). */
  ui: UiRulesSchema,
  /** M7 (ADR 0031): global cooldown, skill rolls, effect cap, mob skill use, hotbar size. */
  skills: SkillRulesSchema,
  /** M6.2 (ADR 0040, optional): waystones and discoveries; absent = both off. */
  world: WorldRulesSchema.optional(),
  /** M4.18 (ADR 0070, optional): ground that hurts; absent = every open ground is harmless. */
  hazards: HazardRulesSchema.optional(),
  /** R2.1 (docs/milestones/R2.md, optional): attacks announced on the ground; absent = no skill may have `ground`. */
  marks: MarkRulesSchema.optional(),
  /** M6.5 (ADR 0083, optional): chests of characters and accounts; absent or `enabled: false` = none. */
  chest: ChestRulesSchema.optional(),
  /** V3 (ADR 0097, optional): buckles of the seven places; absent or `enabled: false` = none. */
  buckles: BuckleRulesSchema.optional(),
  /** P1 (ADR 0095, optional): what the water of `zone.tide` does; content-build asks for both or none. */
  tide: TideRulesSchema.optional(),
  /** D1 (ADR 0099, optional): „Družina“; absent or `enabled: false` = nobody goes with anybody. */
  party: PartyRulesSchema.optional(),
  /** D2 (ADR 0100, optional): somebody who goes with whoever is alone; absent or `enabled: false` = nobody does. */
  companions: CompanionRulesSchema.optional(),
});

/**
 * content/i18n/<locale>.yaml after flattening: dotted key -> ICU MessageFormat string.
 * (The YAML may nest keys; content-build flattens `a: { b: x }` to `a.b: x`.)
 */
export const I18nCatalogSchema = z.record(I18nKey, z.string().min(1));

export type CombatStats = z.output<typeof CombatStatsSchema>;
export type Mob = z.output<typeof MobSchema>;
export type ItemType = z.output<typeof ItemTypeSchema>;
export type EquipSlot = z.output<typeof EquipSlotSchema>;
export type Grade = z.output<typeof GradeSchema>;
export type Item = z.output<typeof ItemSchema>;
export type DropEntry = z.output<typeof DropEntrySchema>;
export type DropTable = z.output<typeof DropTableSchema>;
export type Zone = z.output<typeof ZoneSchema>;
export type BaseAttributes = z.output<typeof BaseAttributesSchema>;
export type CharacterClass = z.output<typeof ClassSchema>;
export type Balance = z.output<typeof BalanceSchema>;
export type XpCurve = Balance['xp_curve'];
export type CharacterRules = z.output<typeof CharacterRulesSchema>;
export type MovementRules = z.output<typeof MovementRulesSchema>;
export type AoiRules = z.output<typeof AoiRulesSchema>;
export type CombatRules = z.output<typeof CombatRulesSchema>;
export type RegenRules = z.output<typeof RegenRulesSchema>;
export type SpawnRules = z.output<typeof SpawnRulesSchema>;
export type AiRules = z.output<typeof AiRulesSchema>;
export type ProgressionRules = z.output<typeof ProgressionRulesSchema>;
export type StatRules = z.output<typeof StatRulesSchema>;
export type ConBandRules = z.output<typeof ConBandRulesSchema>;
export type UiRules = z.output<typeof UiRulesSchema>;
export type InventoryRules = z.output<typeof InventoryRulesSchema>;
export type LootRules = z.output<typeof LootRulesSchema>;
export type ClassGrowth = z.output<typeof ClassGrowthSchema>;
export type MobAppearance = z.output<typeof MobAppearanceSchema>;
export type I18nCatalog = z.output<typeof I18nCatalogSchema>;
