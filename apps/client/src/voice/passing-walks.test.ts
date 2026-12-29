/**
 * What the character hears on real walks (docs/modules/client-voice.md „Hlášky lidí“): the shipped rules, words, people and map (`pnpm
 * content:build`), the ways found on its collision grid, people who walk where their timetable has them. Everybody counts as seen, so the
 * real game is at most as talkative as this. `PASSING_REPORT=1` prints the table of the document.
 */
import { existsSync, readFileSync } from 'node:fs';
import { BIOMES, npcGuideOf, voiceCatalogOf, type ContentBundle } from '@ronnage/content-schema';
import { collisionGridFromRuns, type CollisionGrid } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import type { GroundPoint } from '../npc/contracts';
import { WalkerStore, walksOf } from '../npc/walkers';
import { timeOfDayAt, weatherAt } from '../render/atmosphere/world-time';
import { isTrueNow, occasionRank, type OccasionFacts } from './occasions';
import { Passing } from './passing';

const BUNDLE = new URL('../../../../content/dist/content.bundle.json', import.meta.url);
const ZONE = 'zone.greenhollow';
const STEP_MS = 200;
const RUN_MPS = 9;
const SEEDS = 60;

interface Said {
  readonly s: number;
  readonly npcId: string;
  readonly textKey: string;
}
type Walk = readonly GroundPoint[];

describe.skipIf(!existsSync(BUNDLE))('people talk to who walks past, on the real map', () => {
  let bundle: ContentBundle;
  let place: (name: string) => GroundPoint;
  let way: (...stops: readonly GroundPoint[]) => Walk;
  let play: (walk: Walk, seed: number, holds?: (textKey: string) => boolean) => Said[];

  beforeAll(() => {
    bundle = JSON.parse(readFileSync(BUNDLE, 'utf8')) as ContentBundle;
    const guide = npcGuideOf(bundle);
    const people = guide.zones[ZONE]!;
    const passing = voiceCatalogOf(bundle)!.passing!;
    const { nav } = bundle.maps['map.greenhollow']!;
    const grid = collisionGridFromRuns(nav.cols, nav.rows, nav.cell_size_m, nav.blocked_runs);
    place = (name) => people.find(({ id }) => id === `npc.${name}`)!;

    /** Every stop reached on foot, one point per `STEP_MS` at a run. */
    way = (...stops) => {
      const cells = stops.flatMap((stop, i) => (i === 0 ? [] : routeOf(grid, stops[i - 1]!, stop)));
      const out: GroundPoint[] = [];
      let left = 0;
      cells.forEach((cell, i) => {
        const before = cells[i - 1];
        if (before) left -= Math.hypot(cell.x - before.x, cell.z - before.z);
        if (left > 0) return;
        out.push(cell);
        left += (RUN_MPS * STEP_MS) / 1000;
      });
      return out;
    };

    play = (walk, seed, holds = (textKey) => occasionRank(textKey) === null) => {
      let nowMs = 0;
      const random = randomOf(seed);
      // Another time of the day for every seed: whoever walks is somewhere else.
      const startMs = Date.UTC(2026, 11, 27) + seed * 97_000;
      const walkers = new WalkerStore(walksOf(guide), () => startMs + nowMs);
      const at = (npcId: string) =>
        walkers.placeOf(npcId) ?? people.find(({ id }) => id === npcId) ?? null;
      const passer = new Passing({
        ...passing,
        roleOf: (npcId) => people.find(({ id }) => id === npcId)?.role ?? null,
        random,
        prepare: () => {},
        world: {
          positionOf: at,
          seen: () => true,
          holds,
          nearest(x, z, radiusM) {
            let best: string | null = null;
            let metres = radiusM;
            for (const { id } of people) {
              const { x: px, z: pz } = at(id)!;
              const d = Math.hypot(px - x, pz - z);
              if (d < metres) [best, metres] = [id, d];
            }
            return best;
          },
        },
      });
      const said: Said[] = [];
      for (const point of walk) {
        const remark = passer.step(point, false, (nowMs += STEP_MS));
        if (remark) said.push({ s: nowMs / 1000, ...remark });
      }
      return said;
    };
  });

  /** So long at one place, with a step to the side now and then as somebody does who looks into his bag. */
  const stand = ({ x, z }: GroundPoint, seconds: number): Walk =>
    Array.from({ length: (seconds * 1000) / STEP_MS }, (_, i) => ({
      x: x + (i % 100 < 3 ? (i % 100) * 0.5 : 0),
      z,
    }));

  const measure = (name: string, walk: Walk) => {
    const runs = Array.from({ length: SEEDS }, (_, seed) => play(walk, seed));
    const seconds = (walk.length * STEP_MS) / 1000;
    const { gap_s, words_s } = bundle.voices!.passing!;
    let silence = 0;
    for (const said of runs) {
      let before = 0;
      const heard = new Map<string, number>();
      said.forEach(({ s, textKey }, i) => {
        // The longest clip is 4.0 s: with this pause two never sound together.
        if (i > 0) expect(s - said[i - 1]!.s, name).toBeGreaterThanOrEqual(gap_s);
        expect(s - (heard.get(textKey) ?? -Infinity), textKey).toBeGreaterThanOrEqual(words_s);
        heard.set(textKey, s);
        silence = Math.max(silence, s - before);
        before = s;
      });
      silence = Math.max(silence, seconds - before);
    }
    const counts = runs.map((said) => said.length).sort((a, b) => a - b);
    const mean = counts.reduce((sum, n) => sum + n, 0) / SEEDS;
    const row = {
      walk: name,
      /** In how many of the runs this person said something. */
      heard: (npcName: string) =>
        runs.filter((said) => said.some(({ npcId }) => npcId === `npc.${npcName}`)).length,
      seconds: Math.round(seconds),
      mean: Number(mean.toFixed(1)),
      least: counts[0]!,
      most: counts.at(-1)!,
      perMinute: Number(((mean * 60) / seconds).toFixed(2)),
      silence: Math.round(silence),
    };
    if (process.env.PASSING_REPORT) process.stdout.write(`${JSON.stringify(row)}\n`);
    return row;
  };

  const LIPOVEC = [
    'smith_radim',
    'armourer_bozena',
    'herbalist_vesna',
    'innkeeper_hedvika',
    'keeper_alzbeta',
    'reeve_matej',
  ];

  it('crossing Lipovec: a word or two, not a choir of nine', () => {
    const row = measure(
      'crossing Lipovec',
      way({ x: 30, z: 158 }, { x: 60, z: 128 }, { x: 112, z: 134 }),
    );
    expect(row.most).toBeLessThanOrEqual(2);
    expect(row.mean).toBeGreaterThan(0.3);
  });

  it('ten minutes of errands in Lipovec: everybody once at most', () => {
    const { x, z } = place('reeve_matej');
    const round = LIPOVEC.flatMap((name) => {
      const at = place(name);
      return [{ x: at.x + 1.5, z: at.z + 1.5 }];
    });
    const once = round.flatMap((stop, i) => [...way(round.at(i - 1)!, stop), ...stand(stop, 8)]);
    const walk = Array.from({ length: 12 }, () => once)
      .flat()
      .slice(0, 3000);
    expect(walk.length * STEP_MS).toBeGreaterThan(590_000);
    const row = measure(`errands in Lipovec (${Math.round(x)}, ${Math.round(z)})`, walk);
    expect(row.most).toBeLessThanOrEqual(9);
  });

  it('ten minutes at a trader: at most the one word of the arrival', () => {
    const { x, z } = place('trader_nela');
    const at = { x: x + 1.5, z: z + 1.5 };
    const row = measure('at Nela for ten minutes', [
      ...way({ x: 520, z: 1290 }, at),
      ...stand(at, 600),
    ]);
    expect(row.most).toBeLessThanOrEqual(1);
  });

  it('through Kotvín from the upper gate to the harbour', () => {
    const row = measure(
      'through Kotvín',
      way({ x: 520, z: 1195 }, { x: 520, z: 1250 }, { x: 508, z: 1296 }, { x: 530, z: 1388 }),
    );
    expect(row.most).toBeLessThanOrEqual(3);
    expect(row.mean).toBeGreaterThan(0.7);
    // Coming into a town is an event: one of the two at the gate nearly always, from the middle of the road.
    expect(row.heard('guard_simon') + row.heard('guard_dobromila')).toBeGreaterThan(0.8 * SEEDS);
  });

  it('an evening, rain or a won raid makes nobody say more, only something else', () => {
    const beside = (name: string) => ({ x: place(name).x + 1.5, z: place(name).z + 1.5 });
    const round = [...LIPOVEC, ...LIPOVEC, ...LIPOVEC].map(beside);
    const otylie = place('mirewife_otylie');
    const walks = [
      way(...round),
      way({ x: otylie.x - 25, z: otylie.z }, beside('mirewife_otylie')),
      way({ x: 520, z: 1195 }, { x: 520, z: 1250 }, { x: 508, z: 1296 }, { x: 530, z: 1388 }),
    ];
    const who = (said: Said[]) => said.map(({ s, npcId }) => `${s} ${npcId}`);
    const changed = new Set<string>();
    for (const walk of walks)
      for (let seed = 0; seed < SEEDS; seed++) {
        const plain = play(walk, seed);
        for (const kind of ['event_won', 'event_lost', 'rain', 'fog', 'evening']) {
          const holds = (textKey: string) =>
            occasionRank(textKey) === null || textKey.endsWith(`.${kind}`);
          const said = play(walk, seed, holds);
          expect(who(said), `${kind}, ${seed}`).toEqual(who(plain));
          for (const { textKey } of said) if (textKey.endsWith(kind)) changed.add(kind);
        }
      }
    expect([...changed].sort()).toEqual(['evening', 'event_lost', 'event_won', 'fog', 'rain']);
  });

  it('every line for the evening, rain and fog has its hour where its person stands', () => {
    const { rules, people } = voiceCatalogOf(bundle)!.passing!;
    const visuals = bundle.visuals.atmosphere!;
    const biome = bundle.maps['map.greenhollow']!.biome!;
    const biomeAt = ({ x, z }: GroundPoint) => {
      const cell =
        Math.floor(z / biome.cell_size_m) * biome.cols + Math.floor(x / biome.cell_size_m);
      let past = 0;
      for (let i = 0; i < biome.runs.length; i += 2)
        if ((past += biome.runs[i]!) > cell) return biome.palette[biome.runs[i + 1]!]!;
      throw new Error('outside of the map');
    };
    const shares: Record<string, number> = {};
    const steps = 7 * 24 * 12;
    for (const [npcId, lines] of Object.entries(people))
      for (const textKey of Object.keys(lines)) {
        const kind = textKey.split('.')[2]!;
        if (!['evening', 'rain', 'fog'].includes(kind)) continue;
        const at = biomeAt(place(npcId.slice('npc.'.length)));
        let held = 0;
        for (let i = 0; i < steps; i++) {
          const ms = Date.UTC(2026, 11, 29) + i * 300_000;
          const facts: OccasionFacts = {
            weather: () =>
              weatherAt(ms, visuals.weather, BIOMES.indexOf(at), visuals.moods[at]!.weather),
            hour: () => timeOfDayAt(ms, visuals.day_length_s, visuals.time_offset_s) * 24,
            // A week of somebody who has finished the story.
            isDone: () => true,
            aftermathOf: () => null,
            lastInvasion: () => null,
            inSmoke: () => false,
          };
          if (isTrueNow(textKey, rules, facts)) held++;
        }
        shares[textKey] = held / steps;
      }
    if (process.env.PASSING_REPORT) process.stdout.write(`${JSON.stringify(shares)}\n`);
    expect(Object.keys(shares)).toHaveLength(15);
    for (const [textKey, share] of Object.entries(shares)) {
      expect(share, textKey).toBeGreaterThan(0.03);
      expect(share, textKey).toBeLessThan(0.5);
    }
  });

  it('the main road from Lipovec to Kotvín: long silences, a word where people live', () => {
    const row = measure(
      'Lipovec to Kotvín',
      way(
        { x: 63, z: 135 },
        { x: 112, z: 134 },
        { x: 385, z: 415 },
        { x: 466, z: 766 },
        { x: 500, z: 1024 },
        { x: 520, z: 1232 },
        { x: 508, z: 1296 },
      ),
    );
    expect(row.perMinute).toBeLessThan(2);
    expect(row.mean).toBeGreaterThan(0.7);
  });
});

/** mulberry32: another run of dice per seed. */
function randomOf(seed: number): () => number {
  let a = (seed + 1) * 0x9e3779b1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The shortest way over free cells, eight directions, both ends moved to free ground. */
function routeOf(grid: CollisionGrid, from: GroundPoint, to: GroundPoint): GroundPoint[] {
  const { blocked, cellSize: cellM, cols, rows } = grid;
  const isBlocked = (c: number, r: number) => blocked[r * cols + c] !== 0;
  const cellOf = ({ x, z }: GroundPoint) => {
    const [c, r] = [Math.floor(x / cellM), Math.floor(z / cellM)];
    for (let ring = 0; ring < 12; ring++)
      for (let dr = -ring; dr <= ring; dr++)
        for (let dc = -ring; dc <= ring; dc++)
          if (!isBlocked(c + dc, r + dr)) return (r + dr) * cols + c + dc;
    throw new Error(`no free ground at ${x}, ${z}`);
  };
  const [start, goal] = [cellOf(from), cellOf(to)];
  const cameFrom = new Int32Array(cols * rows).fill(-1);
  cameFrom[goal] = goal;
  let edge = [goal];
  // From the goal, so the way comes out in walking order.
  while (edge.length > 0 && cameFrom[start] === -1) {
    const next: number[] = [];
    for (const cell of edge) {
      const [c, r] = [cell % cols, Math.floor(cell / cols)];
      for (const [dc, dr] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [1, 1],
        [1, -1],
        [-1, 1],
        [-1, -1],
      ] as const) {
        const [nc, nr] = [c + dc, r + dr];
        if (nc < 0 || nr < 0 || nc >= cols || nr >= rows || isBlocked(nc, nr)) continue;
        if (dc && dr && (isBlocked(c + dc, r) || isBlocked(c, r + dr))) continue;
        const to = nr * cols + nc;
        if (cameFrom[to] !== -1) continue;
        cameFrom[to] = cell;
        next.push(to);
      }
    }
    edge = next;
  }
  if (cameFrom[start] === -1)
    throw new Error(`no way from ${from.x}, ${from.z} to ${to.x}, ${to.z}`);
  const out: GroundPoint[] = [];
  for (let cell = start; ; cell = cameFrom[cell]!) {
    out.push({ x: ((cell % cols) + 0.5) * cellM, z: (Math.floor(cell / cols) + 0.5) * cellM });
    if (cell === goal) return out;
  }
}
