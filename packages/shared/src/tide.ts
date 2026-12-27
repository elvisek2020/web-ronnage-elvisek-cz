/**
 * P1 „Moře se vrací“ (ADR 0095, docs/milestones/T1.md): the clock of the sea and what its water does. Everything follows from the world
 * time (`worldMsOf` of the module `npc`, `WorldContext.clock` of the client: one clock, the one the walkers have) and from the content.
 * No message, no state: the simulation, the client and the tools ask the same functions and see the same sea, also after a restart, a
 * sleeping tab or a jump of the clock. Pure, no `Date`.
 */
import {
  decodeGroundRuns,
  decodeHeightField,
  heightFieldAt,
  TIDE_KINDS,
  TIDE_PHASES,
  TIDE_RISE_SCALE,
  type DecodedHeightField,
  type TideKind,
  type TidePhase,
  type TideRules,
  type ZoneMap,
  type ZoneTide,
} from '@ronnage/content-schema';
import { composeSpeedMps } from './speed';
import { headingOfSteerAngle } from './steering';

// --- the clock ------------------------------------------------------------------------------------

export { TIDE_PHASES, type TidePhase };

/** What `tideAt` reads of `zone.tide`. */
export type TideClock = Pick<ZoneTide, 'sea_m' | 'phases_s' | 'warning_s' | 'current_from_m'>;

export interface TideNow {
  readonly phase: TidePhase;
  /** Since the phase began, until the next one begins (ms). */
  readonly sinceMs: number;
  readonly leftMs: number;
  /** 0 = low water … 1 = high water; the same everywhere, how much of it arrives at a place says the map (`rise`). */
  readonly share: number;
  /** Where the gullies run: 1 = home with the flood, -1 = out to sea with the ebb, 0 = they stand. */
  readonly flow: -1 | 0 | 1;
  /** The last `warning_s` of the ebb: the light on the chain, the bell. */
  readonly warning: boolean;
  /** Number of the tide, counted from the epoch; the next ebb is the next one. For what happens once a tide. */
  readonly tide: number;
}

const msOf = (seconds: number): number => Math.round(seconds * 1000);

/** One whole tide (ms). */
export const tidePeriodMs = ({ phases_s }: Pick<TideClock, 'phases_s'>): number =>
  TIDE_PHASES.reduce((sum, phase) => sum + msOf(phases_s[phase]), 0);

/** Slow at both ends, quick in the middle. */
const ease = (t: number): number => t * t * (3 - 2 * t);

const levelOf = ({ sea_m: [low, high] }: Pick<TideClock, 'sea_m'>, share: number): number =>
  low + (high - low) * share;

/** The state of the sea at a time of the world. Any finite time gives an answer, also one before the epoch. */
export function tideAt(clock: TideClock, worldMs: number): TideNow {
  const time = Number.isFinite(worldMs) ? worldMs : 0;
  const period = tidePeriodMs(clock);
  const tide = Math.floor(time / period);
  let sinceMs = time - tide * period;
  let phase: TidePhase = 'ebb';
  let lastsMs = 0;
  for (phase of TIDE_PHASES) {
    lastsMs = msOf(clock.phases_s[phase]);
    if (sinceMs < lastsMs) break;
    if (phase !== 'falling') sinceMs -= lastsMs;
  }
  const leftMs = Math.max(0, lastsMs - sinceMs);
  const part = Math.min(1, sinceMs / lastsMs);
  const share = { ebb: 0, rising: ease(part), flood: 1, falling: 1 - ease(part) }[phase];
  const runs = levelOf(clock, share) >= clock.current_from_m;
  return {
    phase,
    sinceMs,
    leftMs,
    share,
    flow: !runs ? 0 : phase === 'falling' ? -1 : 1,
    warning: phase === 'ebb' && leftMs <= msOf(clock.warning_s),
    tide,
  };
}

/**
 * Level of the sea (m) where `rise` (0–1, `TideGround.riseAt`) of the tide arrives: 0 = a harbour that knows none, 1 = the shoals.
 * Boats, buoys and loot take it for their height.
 */
export function seaLevelAt(clock: TideClock, worldMs: number, rise = 1): number {
  return levelOf(clock, tideAt(clock, worldMs).share * rise);
}

// --- the ground (the compiled layer) -------------------------------------------------------------

/** `TideGround.cover` counts in parts of `TideNow.share`. */
export const TIDE_COVER_STEPS = 200;

/** The layer `map.tide` opened for asking; made once per map, never changed. */
export interface TideGround {
  readonly cols: number;
  readonly rows: number;
  /** Metres per cell. */
  readonly cellSize: number;
  /** By cell, row-major: index into `TIDE_KINDS`. */
  readonly kinds: Uint8Array;
  /**
   * By cell: 0 = the water never does anything there; else the effect is on while `share * TIDE_COVER_STEPS >= cover`. It only depends
   * on the map, so a planner may read it as it is.
   */
  readonly cover: Uint8Array;
  /** First and last cell with an effect; `c1` < `c0` = none. */
  readonly bounds: {
    readonly c0: number;
    readonly r0: number;
    readonly c1: number;
    readonly r1: number;
  };
  /** Compiled height of the ground (m). */
  heightAt(x: number, z: number): number;
  /** How much of the rise arrives there, 0–1. */
  riseAt(x: number, z: number): number;
}

/** Null for a map without the layer: nothing of the tide exists then. */
export function openTideGround(
  { tide: grid, height: field }: Pick<ZoneMap, 'tide' | 'height'>,
  { sea_m }: Pick<ZoneTide, 'sea_m'>,
  { wade_from_m }: Pick<TideRules, 'wade_from_m'>,
): TideGround | null {
  if (!grid || !field) return null;
  const { cols, rows, cell_size_m: cellSize } = grid;
  const kinds = decodeGroundRuns(grid.runs, cols * rows);
  const height = decodeHeightField(field);
  const { cols: riseCols, rows: riseRows, runs } = grid.rise;
  const rise: DecodedHeightField = {
    spacing: field.spacing_m,
    cols: riseCols,
    rows: riseRows,
    heights: Float32Array.from(decodeGroundRuns(runs, riseCols * riseRows)),
  };
  const heightAt = (x: number, z: number) => heightFieldAt(height, x, z);
  const riseAt = (x: number, z: number) => heightFieldAt(rise, x, z) / TIDE_RISE_SCALE;
  const [low, high] = sea_m;
  const cover = new Uint8Array(cols * rows);
  const bounds = { c0: cols, r0: rows, c1: -1, r1: -1 };
  for (let index = 0; index < kinds.length; index++) {
    if (kinds[index] === 0) continue;
    const col = index % cols;
    const row = (index - col) / cols;
    const x = (col + 0.5) * cellSize;
    const z = (row + 0.5) * cellSize;
    const needed = (heightAt(x, z) + wade_from_m - low) / ((high - low) * riseAt(x, z));
    // A cell the compiler marked although high water does not reach the depth: nothing there (a test of the map says so too).
    if (!(needed <= 1)) continue;
    cover[index] = Math.max(1, Math.ceil(needed * TIDE_COVER_STEPS));
    bounds.c0 = Math.min(bounds.c0, col);
    bounds.r0 = Math.min(bounds.r0, row);
    bounds.c1 = Math.max(bounds.c1, col);
    bounds.r1 = Math.max(bounds.r1, row);
  }
  return { cols, rows, cellSize, kinds, cover, bounds, heightAt, riseAt };
}

/** What is under a point, whatever the hour; `none` outside. */
export function tideKindAt(ground: TideGround, x: number, z: number): TideKind {
  const index = cellOf(ground, x, z);
  return index < 0 || ground.cover[index] === 0
    ? 'none'
    : (TIDE_KINDS[ground.kinds[index] as number] ?? 'none');
}

/** `tideKindAt` while the water stands there deep enough to do something now, else `none`. */
export function floodedKindAt(
  ground: TideGround,
  { share }: Pick<TideNow, 'share'>,
  x: number,
  z: number,
): TideKind {
  const index = cellOf(ground, x, z);
  if (index < 0 || !isCovered(ground.cover[index] as number, share)) return 'none';
  return TIDE_KINDS[ground.kinds[index] as number] ?? 'none';
}

/** Is a cell with this number of `TideGround.cover` under water that does something? */
export const isCovered = (cover: number, share: number): boolean =>
  cover > 0 && share * TIDE_COVER_STEPS >= cover;

/** Metres of water over the ground, negative = it is dry. For the eye; rules ask `floodedKindAt`. */
export function waterDepthAt(
  ground: TideGround,
  clock: TideClock,
  worldMs: number,
  x: number,
  z: number,
): number {
  return seaLevelAt(clock, worldMs, ground.riseAt(x, z)) - ground.heightAt(x, z);
}

function cellOf({ cellSize, cols, rows }: TideGround, x: number, z: number): number {
  const col = Math.floor(x / cellSize);
  const row = Math.floor(z / cellSize);
  return col >= 0 && row >= 0 && col < cols && row < rows ? row * cols + col : -1;
}

// --- wading ---------------------------------------------------------------------------------------

/**
 * Fastest step (m/s) of a character of `level` in water that slows, null = the water does not slow it any more. Below the first level of
 * `balance.tide.step_mps` it is walking, between two levels the lower one counts, above the last one null.
 */
export function wadeStepOf(
  level: number,
  stepMps: TideRules['step_mps'],
  walkMps: number,
): number | null {
  const levels = Object.keys(stepMps)
    .map(Number)
    .sort((a, b) => a - b);
  if (levels.length === 0 || level > (levels.at(-1) as number)) return null;
  const known = levels.filter((one) => one <= level).at(-1);
  return known === undefined ? walkMps : Math.max(walkMps, stepMps[String(known)] as number);
}

/** Why somebody runs or does not. */
export interface RunReasons {
  /** The player wants to run. */
  readonly intent: boolean;
  /** Blows fell a moment ago. */
  readonly locked: boolean;
  /** `wadeStepOf` while the character stands in water that slows, null = dry or slowed by nothing. */
  readonly wadeStep: number | null;
}

/**
 * The factor of the source `locomotion` (`composeSpeedFactor`): 1 = walking, `runFactor` = running, between them in the water. Both sides
 * take the number from here, so they get the same double. Whoever walks or fights notices no water: his 5 m/s are never less.
 */
export function runFactorOf(
  { intent, locked, wadeStep }: RunReasons,
  { runFactor, walkMps }: { readonly runFactor: number; readonly walkMps: number },
): number {
  if (!intent || locked || !(runFactor > 1)) return 1;
  if (wadeStep === null) return runFactor;
  return Math.min(runFactor, Math.max(1, wadeStep / walkMps));
}

/** What the client knows of its own speed when it asks how fast a step in the water is. */
export interface OwnSpeed {
  /** `TideGuide.movement`. */
  readonly walkMps: number;
  readonly runFactor: number;
  /** Factor of the source `effects` (`SKILLS.moveFactor`), 1 = none. */
  readonly effects: number;
}

/**
 * The speed of a predicted step in the water, out of the speed on dry ground (`dryMps`, what the steering was told): the double of the server for whoever
 * runs. Who walks stays as he is, and so does whoever has a speed of another source (`gm`, the test mode of staff): the water does not slow him.
 */
export function wadingSpeedMps(dryMps: number, own: OwnSpeed, wadeStep: number | null): number {
  const { effects, runFactor, walkMps } = own;
  const isRunning = dryMps === composeSpeedMps(walkMps, { effects, locomotion: runFactor });
  if (wadeStep === null || !isRunning) return dryMps;
  const locomotion = runFactorOf({ intent: true, locked: false, wadeStep }, own);
  return composeSpeedMps(walkMps, { effects, locomotion });
}

// --- the ride -------------------------------------------------------------------------------------

/**
 * Does a stick pushed to `steerAngle` (16 bits) point along a current that goes to `flowHeading`? Then it is no step of its own and a ride goes on
 * (`balance.tide.along_deg`): the simulation and the client ask the same, or the figure would walk on the screen while the server carries it.
 */
export function isAlongFlow(steerAngle: number, flowHeading: number, alongDeg: number): boolean {
  const turned = headingOfSteerAngle(steerAngle) - flowHeading;
  return Math.abs(Math.atan2(Math.sin(turned), Math.cos(turned))) <= (alongDeg * Math.PI) / 180;
}
