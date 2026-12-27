/**
 * P1 „Moře se vrací“ (docs/milestones/T1.md, ADR 0095): a sea that comes and goes. `zone.tide` says when and how far, `balance.tide`
 * what the water does to whoever stands in it, `map.tide` (compiled by content-build) where. All three are optional: a zone without
 * them is the game of before. **No cell ever changes from walkable to closed**, the water only slows and carries.
 *
 * What the numbers mean at a moment is in `tide.ts` of @ronnage/shared. This file imports only ./common, ./world and the run codec.
 */
import { z } from 'zod';
import { NonNegativeInt, Positive, PositiveInt, QuestId, Vec2 } from './common';
import { WorldRefId } from './world';

// --- zone.tide ------------------------------------------------------------------------------------

/** `[x, z]` in metres. */
const TidePoint = z.tuple([z.number(), z.number()]);
export type TidePoint = z.output<typeof TidePoint>;
/** Few points by hand; everybody draws the same curve through them with `smoothLine` of @ronnage/shared. */
const TideLine = z.array(TidePoint).min(2).max(64);

/** A gully: the deepest line of the shoals, a current in the hours when the water moves. */
export const TideGullySchema = z.strictObject({
  id: WorldRefId,
  /** Half its width (m). */
  half_m: Positive.max(20),
  /** Written from where the sea comes from towards the land: the direction of the flood. */
  line: TideLine,
});
export type TideGully = z.output<typeof TideGullySchema>;

/** The chain of the great anchor. Which of its links stand and are solid: `chainLinksOf` of @ronnage/shared. */
export const TideChainSchema = z.strictObject({
  line: TideLine,
  /** Its end behind the pool: every link lies, there one fights. */
  tail: TideLine.optional(),
});
export type TideChain = z.output<typeof TideChainSchema>;

// --- moments of the tide (P3 to P5) ----------------------------------------------------------------

/** In this order for ever: low water, it comes, high water, it goes. */
export const TIDE_PHASES = ['ebb', 'rising', 'flood', 'falling'] as const;
export const TidePhaseSchema = z.enum(TIDE_PHASES);
export type TidePhase = z.output<typeof TidePhaseSchema>;

/** A moment of every tide: so long after the beginning of a phase (s). */
export const TideMomentSchema = z.strictObject({
  phase: TidePhaseSchema,
  after_s: NonNegativeInt.default(0),
});
export type TideMoment = z.output<typeof TideMomentSchema>;

/**
 * `zone.spawns[].phase`: these creatures come when `from` begins, once a tide: who is beaten comes back with the next one, whatever `respawn_s`
 * says. When `to` begins they leave, whoever is in a fight as soon as it is over. A start of the zone between the two brings them at once.
 */
export const SpawnPhaseSchema = z
  .strictObject({ from: TidePhaseSchema, to: TidePhaseSchema })
  .refine(({ from, to }) => from !== to, { error: 'must leave in another phase than it comes' });
export type SpawnPhase = z.output<typeof SpawnPhaseSchema>;

/** The object of a `quest_use` that takes the find of the day; no quest object may have this id. */
export const FIND_OBJECT_ID = 'tide_find';

/** What the ebb leaves: one find a day for each character, always the next one it does not have. Texts `find.<id>.name`, `.desc`. */
export const TideFindsSchema = z.strictObject({
  /** In the order they come. Never the id of an area or a waystone of the zone: an older server takes a find for a landmark. */
  ids: z.array(WorldRefId).min(1).max(64),
  /** Where the find of a day may lie. */
  places: z.array(Vec2).min(1).max(64),
  /** The shelf in the village they stand on afterwards. */
  shelf: Vec2,
});
export type TideFinds = z.output<typeof TideFindsSchema>;

/** P5: a lamp of the string over the sea; each player sees those of its own finished quests (client only). */
export const TideLightSchema = z.strictObject({
  /** `light.<id>.name`: for whom it burns. */
  id: WorldRefId,
  at: Vec2,
  /** It hangs there for whoever has finished this one. */
  quest: QuestId,
});
export type TideLight = z.output<typeof TideLightSchema>;

export const ZoneTideSchema = z
  .strictObject({
    /** Level of the sea at low and at high water (m). The first one is the level of the zone's sea on every client. */
    sea_m: z.tuple([z.number(), z.number()]),
    /** How long each part lasts (s), in this order for ever. The first ebb began at the epoch. */
    phases_s: z.strictObject({
      ebb: Positive,
      rising: Positive,
      flood: Positive,
      falling: Positive,
    }),
    /** The sea announces itself in the last part of the ebb, this long (s). */
    warning_s: Positive,
    /** The gullies run while the sea stands at this level or higher (m) and the water moves or has come. */
    current_from_m: z.number(),
    /**
     * How far around the shoals the sea rises: all of it up to `full_m` from them, nothing from `none_m` on (m). Northwards it fades out
     * between the two z of `north_z` (first nothing, then all of it), or a harbour would rise. Read by content-build only (`map.tide.rise`).
     */
    reach: z.strictObject({
      full_m: Positive,
      none_m: Positive,
      north_z: z.tuple([z.number(), z.number()]).optional(),
    }),
    gullies: z.array(TideGullySchema).max(8),
    chain: TideChainSchema.optional(),
    finds: TideFindsSchema.optional(),
    /** P5: the string of lights, in the order they are hung. When all of them burn, something answers from the fog. */
    lights: z.array(TideLightSchema).min(1).max(12).optional(),
  })
  .superRefine((tide, ctx) => {
    const bad = (path: PropertyKey[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    const [low, high] = tide.sea_m;
    if (low >= high) bad(['sea_m'], 'low water must lie below high water');
    if (tide.current_from_m <= low || tide.current_from_m >= high)
      bad(['current_from_m'], 'must lie between low and high water');
    if (tide.warning_s >= tide.phases_s.ebb)
      bad(['warning_s'], 'must be shorter than `phases_s.ebb`');
    const { full_m, none_m, north_z } = tide.reach;
    if (full_m >= none_m) bad(['reach', 'none_m'], 'must be more than `full_m`');
    if (north_z && north_z[0] >= north_z[1]) bad(['reach', 'north_z'], 'must grow to the south');
    const unique = (ids: readonly string[], path: PropertyKey[]) => {
      if (new Set(ids).size !== ids.length) bad(path, 'duplicate id');
    };
    unique(
      tide.gullies.map(({ id }) => id),
      ['gullies'],
    );
    if (tide.finds) unique(tide.finds.ids, ['finds', 'ids']);
    unique(
      (tide.lights ?? []).map(({ id }) => id),
      ['lights'],
    );
  });
export type ZoneTide = z.output<typeof ZoneTideSchema>;

// --- balance.tide ---------------------------------------------------------------------------------

export const TideRulesSchema = z
  .strictObject({
    /** Shoal and gully slow a player and gullies carry him from this depth of the water on (m). content-build marks no cell with less at high water. */
    wade_from_m: Positive.max(2),
    /**
     * Fastest step in such water by level (m/s). Below the first level it is walking (`movement.player_speed_mps`), between two levels
     * the lower one counts, above the last one the water slows nobody. Never slower than walking.
     */
    step_mps: z
      .record(z.string().regex(/^[1-9]\d*$/, 'must be a level'), Positive)
      .refine((steps) => Object.keys(steps).length > 0, { error: 'needs at least one level' }),
    /** So long without a break in a running gully, and it takes the character along (s). */
    carry_after_s: Positive.max(30),
    ride_mps: Positive.max(30),
    /** A held stick or key that points along the current (at most this far beside it) does not end the ride (degrees). */
    along_deg: Positive.max(180),
  })
  .superRefine(({ step_mps }, ctx) => {
    // Object keys that are integers come in ascending order.
    const steps = Object.values(step_mps);
    if (steps.some((step, i) => i > 0 && step <= (steps[i - 1] as number)))
      ctx.addIssue({ code: 'custom', path: ['step_mps'], message: 'must grow with the level' });
  });
export type TideRules = z.output<typeof TideRulesSchema>;

// --- map.tide (compiled) --------------------------------------------------------------------------

/** What the water does in a cell of a metre; the index is the number in `map.tide.runs`. Nobody asks the ground type. */
export const TIDE_KINDS = ['none', 'shoal', 'gully'] as const;
export type TideKind = (typeof TIDE_KINDS)[number];
/** `map.tide.rise` counts in parts of the whole rise: 100 = all of it. */
export const TIDE_RISE_SCALE = 100;

const PairRuns = z.array(NonNegativeInt);

/**
 * The compiled layer. `runs` are `[length, kind, …]` pairs, row-major like `GroundGrid.runs`, over cells of a metre. A cell is `shoal` or
 * `gully` only if its ground is `tideflat` or `gully` **and** high water stands at least `balance.tide.wade_from_m` over the compiled
 * height in its middle, so what slows is what one sees under water. `rise` says, at every sample of the height field, how much of the
 * rise arrives there (`[length, 0 … TIDE_RISE_SCALE, …]`), straight lines between them. Codec: `encodeGroundRuns`, `decodeGroundRuns`.
 */
export const TideGridSchema = z
  .strictObject({
    cell_size_m: Positive,
    cols: PositiveInt,
    rows: PositiveInt,
    runs: PairRuns,
    rise: z.strictObject({ cols: PositiveInt, rows: PositiveInt, runs: PairRuns }),
  })
  .superRefine((grid, ctx) => {
    const check = (
      { cols, rows, runs }: { cols: number; rows: number; runs: number[] },
      max: number,
      path: PropertyKey[],
    ) => {
      const bad = (message: string) => ctx.addIssue({ code: 'custom', path, message });
      if (runs.length % 2 !== 0) return bad('runs must be [length, value] pairs');
      const total = runs.reduce((sum, run, i) => (i % 2 === 0 ? sum + run : sum), 0);
      if (total !== cols * rows) bad(`runs sum to ${total}, expected cols * rows = ${cols * rows}`);
      if (runs.some((value, i) => i % 2 === 1 && value > max)) bad(`values go from 0 to ${max}`);
    };
    check(grid, TIDE_KINDS.length - 1, ['runs']);
    check(grid.rise, TIDE_RISE_SCALE, ['rise', 'runs']);
  });
export type TideGrid = z.output<typeof TideGridSchema>;
