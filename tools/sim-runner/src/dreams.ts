/**
 * V1 (ADR 0096, docs/milestones/V1.md): many fights of one careful player against a dream, and what the design asks of them: how often he wins,
 * how long it takes, and what the floods were like, counted from inside the engine: how far the nearest crust lay, how often a clod had to
 * fall, whether there was a second crust for the long glow. Bands: dreams.test.ts.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { type EntityId, HazardCrust, Position, type Simulation } from '@ronnage/sim';
import type { GearTier } from './economy';
import { guardianFight, type GuardianFight, type GuardianOptions } from './guardian';

/** One flood, at the moment it is announced. */
export interface FloodSeen {
  isLong: boolean;
  /** To the edge of the nearest crust a blow has left (m), Infinity = there is none. */
  ownM: number;
  /** To the edge of the nearest one, clods too (m). */
  nearestM: number;
  /** Glow between the nearest two (m), Infinity = there is only one. */
  hopM: number;
  clods: number;
  /** It hit him; he burned so many times before it fell. */
  hit: boolean;
  burns: number;
}

export interface DreamFight extends GuardianFight {
  floods: FloodSeen[];
}

function watchFloods(content: ContentBundle, floods: FloodSeen[]) {
  return ({ world, bus }: Simulation, player: EntityId, dreamer: EntityId): void => {
    bus.on('skills.cast_started', ({ entity, skillId }) => {
      const glow = content.skills[skillId]?.ground?.glow;
      if (entity !== dreamer || !glow) return;
      const from = world.require(player, Position);
      const crusts = world.query(HazardCrust).map((id) => {
        const { r, clod } = world.require(id, HazardCrust);
        const { x, z } = world.require(id, Position);
        return { x, z, r, clod, m: Math.max(0, Math.hypot(x - from.x, z - from.z) - r) };
      });
      const [first, ...others] = [...crusts].sort((a, b) => a.m - b.m);
      const hops = others.map(({ x, z, r }) =>
        first ? Math.max(0, Math.hypot(x - first.x, z - first.z) - r - first.r) : Infinity,
      );
      floods.push({
        isLong: glow.s > glow.carries_s,
        ownM: Math.min(Infinity, ...crusts.filter(({ clod }) => !clod).map(({ m }) => m)),
        nearestM: first?.m ?? Infinity,
        hopM: Math.min(Infinity, ...hops),
        clods: crusts.filter(({ clod }) => clod).length,
        ...{ hit: false, burns: 0 },
      });
    });
    bus.on('marks.ended', ({ source, skillId, hit }) => {
      const last = floods.at(-1);
      if (source !== dreamer || !last || !content.skills[skillId]?.ground?.glow) return;
      last.hit = hit.includes(player);
    });
    bus.on('hazards.burned', () => {
      const last = floods.at(-1);
      if (last) last.burns += 1;
    });
  };
}

export type DreamOptions = Pick<
  GuardianOptions,
  'classId' | 'dodge' | 'level' | 'answer' | 'hopsAfterMs'
> & {
  gear?: GearTier['name'];
  draughts?: number;
};

export function dreamFights(
  content: ContentBundle,
  encounterId: string,
  { gear = 'beacon', draughts = 3, ...who }: DreamOptions,
  seeds: readonly number[],
): DreamFight[] {
  return seeds.map((seed) => {
    const floods: FloodSeen[] = [];
    const watch = watchFloods(content, floods);
    const fight = guardianFight({ content, encounterId, seed, gear, draughts, watch, ...who });
    return { ...fight, floods };
  });
}

const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
/** The value below which this share of them lies. */
const quantile = (values: readonly number[], share: number): number =>
  [...values].sort((a, b) => a - b)[Math.floor(share * values.length)] ?? 0;

/** What a table of fights says. All counts of floods are shares of 0 to 1. */
export function dreamNumbers(all: readonly DreamFight[], { near_m }: { near_m: number }) {
  const floods = all.flatMap((fight) => fight.floods);
  const long = floods.filter(({ isLong }) => isLong);
  const share = (list: readonly FloodSeen[], is: (flood: FloodSeen) => boolean) =>
    list.filter(is).length / Math.max(1, list.length);
  const hasClod = ({ clods }: FloodSeen) => clods > 0;
  const own = floods.map(({ ownM }) => ownM);
  const of = (value: (fight: DreamFight) => number) => mean(all.map(value));
  return {
    won: of(({ result }) => Number(result === 'won')),
    seconds: of(({ seconds }) => seconds),
    drunk: of(({ drunk }) => drunk),
    marks: of(({ marks }) => marks),
    marked: of(({ marked }) => marked),
    /** Health lost to marks and the first moment of floods, to plain blows, to the glow. */
    lost: [
      of(({ taken }) => taken.marks),
      of(({ taken }) => taken.blows),
      of(({ taken }) => taken.embers),
    ],
    floods: floods.length,
    long: long.length,
    /** A clod had to fall; because nothing of his own lay near enough; before a long glow. */
    clod: share(floods, hasClod),
    far: share(floods, ({ ownM }) => ownM > near_m),
    clodLong: share(long, hasClod),
    /** To the nearest crust of his own, half of the floods and nine of ten (m). */
    ownHalfM: quantile(own, 0.5),
    ownNineM: quantile(own, 0.9),
    /** The worst that ever was: the way to the nearest one, the glow between it and the next (m). */
    farthestM: Math.max(0, ...floods.map(({ nearestM }) => nearestM)),
    widestM: Math.max(0, ...long.map(({ hopM }) => hopM)),
    hit: share(floods, ({ hit }) => hit),
    untouched: share(floods, ({ hit, burns }) => !hit && burns === 0),
  };
}
export type DreamNumbers = ReturnType<typeof dreamNumbers>;

const percent = (share: number) => `${Math.round(100 * share)} %`;

/** One line of the table in docs/milestones/V1.md. */
export const dreamLine = (n: DreamNumbers): string =>
  [
    `won ${percent(n.won)}, ${n.seconds.toFixed(0)} s, ${n.drunk.toFixed(1)} draughts`,
    `${n.marked.toFixed(1)} of ${n.marks.toFixed(1)} marks`,
    `lost ${n.lost.map((points) => points.toFixed(0)).join('/')}`,
    `${n.floods} floods, ${n.long} long, clod ${percent(n.clod)} (far ${percent(n.far)}, long ${percent(n.clodLong)})`,
    `own crust ${n.ownHalfM.toFixed(1)}/${n.ownNineM.toFixed(1)} m, at most ${n.farthestM.toFixed(1)}, hop ${n.widestM.toFixed(1)}`,
    `hit ${percent(n.hit)}, untouched ${percent(n.untouched)}`,
  ].join(' | ');
