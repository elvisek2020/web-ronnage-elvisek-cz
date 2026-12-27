/**
 * V1 (ADR 0096, docs/milestones/V1.md): „Kam to udeří, tam je pak bezpečno.“ Every blow leaves a crust on the ground, a flood strikes and
 * burns whoever stands on none. Pure and one for both sides: the simulation judges with it (`graceM` = `balance.marks.grace_m`), the client
 * draws and warns (`graceM` 0 = as drawn). Times are those of the caller. Without crusts everything answers as before them.
 */
import type { CrustRules, FloodGlow } from '@ronnage/content-schema';
import {
  insideMark,
  type PlacedMark,
  wayAround,
  type WayOut,
  type WayOutOptions,
} from './ground-marks';
import { hazardProbes } from './hazards';

interface Place {
  x: number;
  z: number;
}

/** A round island: x, z = its middle, `r` as drawn (m). */
export interface Crust extends Place {
  r: number;
}

/** A crust that lies there. The simulation keeps it, the client reads it from `ground_mark` with `crust`. */
export interface LaidCrust extends Crust {
  id: number;
  laidMs: number;
  /** Crumbles by itself then, unless a flood says otherwise (`crustGoneAtMs`). */
  untilMs: number;
  /** Since when it carries somebody through the flood that glows; absent = nobody has stood on it. */
  carriesSinceMs?: number;
  /** Fell for one flood, does not count into `hardens.most`. */
  clod?: true;
}

/** Is a centre at (x, z) on the crust? The mercy lies on the side of the player: whoever only touches its edge is on it. */
export const onCrust = (crust: Crust, x: number, z: number, graceM: number): boolean =>
  Math.hypot(x - crust.x, z - crust.z) <= crust.r + graceM;

const onAnyCrust = (crusts: readonly Crust[], x: number, z: number, graceM: number): boolean =>
  crusts.some((crust) => onCrust(crust, x, z, graceM));

/**
 * The one crust that carries whoever stands at (x, z), null = none. Where several lie over each other, one after the other melts: first the
 * one that carries already, then the nearest, so two that touch are worth two.
 */
export function carrierOf<C extends LaidCrust>(
  crusts: readonly C[],
  x: number,
  z: number,
  graceM: number,
): C | null {
  const away = (crust: C) => Math.hypot(x - crust.x, z - crust.z);
  const since = (crust: C) => crust.carriesSinceMs ?? Infinity;
  const isBefore = (a: C, b: C): boolean =>
    since(a) === since(b)
      ? away(a) === away(b)
        ? a.id < b.id
        : away(a) < away(b)
      : since(a) < since(b);
  let best: C | null = null;
  for (const crust of crusts) {
    if (onCrust(crust, x, z, graceM) && (best === null || isBefore(crust, best))) best = crust;
  }
  return best;
}

/** Does the mark hit a centre at (x, z)? A flood spares whoever stands on a crust, every other shape does not care for them. */
export const strikesAt = (
  mark: PlacedMark,
  crusts: readonly Crust[],
  x: number,
  z: number,
  graceM: number,
): boolean =>
  insideMark(mark, x, z, graceM) &&
  !(mark.shape.kind === 'flood' && onAnyCrust(crusts, x, z, graceM));

/** Ground that burns for a while: a patch a mark left behind, or the glow of a flood. */
export interface GroundFire {
  hazard: string;
  mark: PlacedMark;
}

/** What lies on the ground for one character now. */
export interface GroundNow<F extends GroundFire> {
  /** Burning ground of the map at a point, null = none. */
  mapAt: (x: number, z: number) => string | null;
  /** In the order they are asked: the first one that holds the point counts. */
  fires: readonly F[];
  crusts: readonly Crust[];
  graceM: number;
}

/**
 * **Does it burn here?** The only answer, for the simulation, the client and the tests: not on a crust, whatever lies below it; else the ground
 * of the map, else the first fire (`fire` null = the map).
 */
export function burnsAt<F extends GroundFire>(
  { mapAt, fires, crusts, graceM }: GroundNow<F>,
  x: number,
  z: number,
): { hazard: string; fire: F | null } | null {
  const ground = mapAt(x, z);
  const fire =
    ground === null ? (fires.find(({ mark }) => insideMark(mark, x, z, graceM)) ?? null) : null;
  const hazard = ground ?? fire?.hazard;
  if (hazard === undefined || onAnyCrust(crusts, x, z, graceM)) return null;
  return { hazard, fire };
}

/**
 * Where the crust of a blow lies: the middle of a circle; of a cone and a line the feet of whom it was aimed at **when it was laid**, but never
 * beyond its end, or it would lie where nothing has struck. Null for a shape that leaves none.
 */
export function crustSpotOf({ shape, x, z, heading }: PlacedMark, target: Place): Place | null {
  if (shape.kind === 'ring' || shape.kind === 'flood') return null;
  if (shape.kind === 'circle') return { x, z };
  const reach = shape.kind === 'line' ? shape.len : shape.r;
  const m = Math.min(Math.hypot(target.x - x, target.z - z), reach);
  return { x: x + m * Math.sin(heading), z: z + m * Math.cos(heading) };
}

/**
 * What a new crust at `at` takes away: those it `broke` (struck again, `rules.breaks_m`), then the oldest that `crumbled` because `most` may
 * lie there with it, the one that carries somebody last of all. Clods break too, but do not count and never crumble for another one.
 */
export function crustsLostTo<C extends LaidCrust>(
  crusts: readonly C[],
  at: Place,
  most: number,
  { breaks_m }: Pick<CrustRules, 'breaks_m'>,
): { broke: C[]; crumbled: C[] } {
  const isStruck = ({ x, z }: C) => Math.hypot(x - at.x, z - at.z) < breaks_m;
  const carries = ({ carriesSinceMs }: C) => Number(carriesSinceMs !== undefined);
  const old = crusts
    .filter((crust) => !isStruck(crust) && !crust.clod)
    .sort((a, b) => carries(a) - carries(b) || a.laidMs - b.laidMs || a.id - b.id);
  return {
    broke: crusts.filter(isStruck),
    crumbled: old.slice(0, Math.max(0, old.length + 1 - most)),
  };
}

/** A flood from its announcement until its glow falls. */
export interface FloodTimes {
  glowEndsMs: number;
  /** `glow.carries_s`. */
  carriesMs: number;
}

/**
 * When a crust is gone. By itself at `untilMs`, but never during a flood nobody has used it in yet: whoever runs to it finds it. Once it carries
 * somebody it melts, also without him, and at the latest with the glow: one crust, one flood. `flood` = the one that is announced or glows.
 */
export function crustGoneAtMs(
  { untilMs, carriesSinceMs }: Pick<LaidCrust, 'untilMs' | 'carriesSinceMs'>,
  flood: FloodTimes | null,
): number {
  if (carriesSinceMs !== undefined)
    return flood ? Math.min(carriesSinceMs + flood.carriesMs, flood.glowEndsMs) : carriesSinceMs;
  return flood ? Math.max(untilMs, flood.glowEndsMs) : untilMs;
}

/** Does the glow outlast one crust, so that everybody needs a second one? */
export const needsHop = ({ s, carries_s }: Pick<FloodGlow, 's' | 'carries_s'>): boolean =>
  s > carries_s;

export interface ClodOptions {
  /** `needsHop` of the flood. */
  hop: boolean;
  /** May a clod lie with its middle here: open ground, all of it in the arena? */
  isFree: (x: number, z: number) => boolean;
  /** 0–1: the direction that is tried first (a roll of the caller). */
  turn: number;
}

const DIRECTIONS = 16;
/** Way to the edge of the first clod as a share of `near_m`: half of it, so there is something to do; else nearer, else farther. */
const FIRST_SHARES = [0.5, 0.25, 0.9] as const;
/** Glow between two crusts as a share of `hop_m`: half of it, else they touch. */
const HOP_SHARES = [0.5, 0] as const;

function freeAround(
  { x, z }: Place,
  distances: readonly number[],
  { isFree, turn }: ClodOptions,
): Place | null {
  for (const m of distances) {
    for (let i = 0; i < DIRECTIONS; i++) {
      const angle = 2 * Math.PI * (turn + i / DIRECTIONS);
      const at = { x: x + m * Math.sin(angle), z: z + m * Math.cos(angle) };
      if (isFree(at.x, at.z)) return at;
    }
  }
  return null;
}

/**
 * The clods that fall for somebody at `from` when a flood is announced (0–2, the nearer one first): one when the edge of the nearest crust is
 * farther than `near_m`, where nothing is free under his own feet; before a glow that outlasts a crust a second one, when nothing lies within
 * `hop_m` of the nearest. `crusts` = those he can walk to.
 */
export function clodPlaces(
  from: Place,
  crusts: readonly Crust[],
  { r, near_m, hop_m }: CrustRules['clods'],
  options: ClodOptions,
): Crust[] {
  const fallen: Crust[] = [];
  const edgeM = (crust: Crust) => Math.hypot(crust.x - from.x, crust.z - from.z) - crust.r;
  let [nearest] = [...crusts].sort((a, b) => edgeM(a) - edgeM(b));
  if (!nearest || edgeM(nearest) > near_m) {
    const distances = FIRST_SHARES.map((share) => r + near_m * share);
    const { x, z } = freeAround(from, distances, options) ?? from;
    nearest = { x, z, r };
    fallen.push(nearest);
  }
  const first = nearest;
  const glowM = (crust: Crust) =>
    Math.hypot(crust.x - first.x, crust.z - first.z) - crust.r - first.r;
  if (options.hop && !crusts.some((crust) => crust !== first && glowM(crust) <= hop_m)) {
    const distances = HOP_SHARES.map((share) => first.r + r + hop_m * share);
    // Nowhere beside it: half over it, still a crust of its own.
    const at = freeAround(first, [...distances, (first.r + r) / 2], options);
    if (at) fallen.push({ ...at, r });
  }
  return fallen;
}

/**
 * Shortest way for somebody at `from` onto a crust, null = none within `maxM`: what `wayOut` is for the other shapes. Straight to the nearest
 * edges first, then around walls.
 */
export function wayToCrust(
  crusts: readonly Crust[],
  from: Place,
  { walkable, maxM, free = () => true }: Pick<WayOutOptions, 'free' | 'maxM' | 'walkable'>,
): WayOut | null {
  const isOn = (x: number, z: number) => onAnyCrust(crusts, x, z, 0) && free(x, z);
  if (isOn(from.x, from.z)) return { x: from.x, z: from.z, m: 0 };
  const straight = crusts
    .flatMap((crust): WayOut[] => {
      const away = Math.hypot(crust.x - from.x, crust.z - from.z);
      const m = away - crust.r;
      if (m < 0 || m > maxM) return [];
      // A hand behind the edge, so that rounding leaves nobody outside.
      const share = Math.min(1, (m + 0.05) / away);
      const to = {
        x: from.x + (crust.x - from.x) * share,
        z: from.z + (crust.z - from.z) * share,
      };
      const isOpen = [...hazardProbes(from, to, Infinity)].every((p) => walkable(p.x, p.z));
      return isOpen && isOn(to.x, to.z) ? [{ ...to, m }] : [];
    })
    .sort((a, b) => a.m - b.m)[0];
  const isNearest =
    straight &&
    crusts.every((c) => Math.hypot(c.x - from.x, c.z - from.z) - c.r >= straight.m - 1e-6);
  if (straight && isNearest) return straight;
  const around = wayAround(from, { walkable, maxM }, isOn);
  return around && (!straight || around.m < straight.m) ? around : (straight ?? null);
}
