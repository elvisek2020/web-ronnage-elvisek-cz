/**
 * V1 (ADR 0096, docs/milestones/V1.md §6): is the dream of U Hlásky a good one? Real content, GAME_MODULES and hands at its real place, nobody
 * else around, crusts, floods and clods from inside the engine. A daily thing is no exam: whoever looks at the ground at all wins with three
 * draughts, with both classes, at level 20 in the gear of 18 and at 23 in the gear of 21. When the numbers move out of the bands of the
 * design (§5.2, five points off at most), change the content, never the bands.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import { hazardAt, hazardGridFor, isWalkable, navGridFor } from '@ronnage/sim';
import { beforeAll, describe, expect, it } from 'vitest';
import { dreamFights, dreamLine, type DreamNumbers, dreamNumbers } from './dreams';

const DREAM = 'encounter.dream_hlaska';
const SEEDS = Array.from({ length: 30 }, (_, i) => i + 1);
/** Nothing but rounding is forgiven (m). */
const ROUNDING_M = 0.01;

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
});

const clodsOf = ({ balance }: ContentBundle) => balance.marks!.crusts!.clods;

/** Leaves of the marks, and the least share of fights he wins. */
const BANDS = [
  { dodge: 1, atLeast: 0.95 },
  { dodge: 0.8, atLeast: 0.95 },
  { dodge: 0.65, atLeast: 0.95 },
  { dodge: 0.4, atLeast: 0.93 },
];

describe.each([
  { classId: 'class.warden', level: 20, gear: 'beacon' },
  { classId: 'class.rune_mage', level: 20, gear: 'beacon' },
  { classId: 'class.warden', level: 23, gear: 'shoal' },
  { classId: 'class.rune_mage', level: 23, gear: 'shoal' },
] as const)('$classId of level $level in $gear', ({ classId, level, gear }) => {
  const rows = new Map<number, DreamNumbers>();
  const row = (dodge: number): DreamNumbers => {
    const known = rows.get(dodge);
    if (known) return known;
    const fights = dreamFights(content, DREAM, { classId, level, gear, dodge }, SEEDS);
    const numbers = dreamNumbers(fights, clodsOf(content));
    rows.set(dodge, numbers);
    return numbers;
  };

  it.each(BANDS)('leaves $dodge of the marks: wins at least $atLeast', ({ dodge, atLeast }) => {
    const numbers = row(dodge);
    expect(numbers.won, dreamLine(numbers)).toBeGreaterThanOrEqual(atLeast);
    // „Settles it in a minute and a half.“
    expect(numbers.seconds, dreamLine(numbers)).toBeGreaterThan(55);
    expect(numbers.seconds, dreamLine(numbers)).toBeLessThan(135);
  });

  it('nothing hits whoever leaves every mark and goes to a crust in time', () => {
    const numbers = row(1);
    expect([numbers.marked, numbers.lost[0]], dreamLine(numbers)).toEqual([0, 0]);
    // The step to the second crust costs a burn at most now and then, never a mouthful.
    const { hp_pct_per_s } = content.skills['skill.dream_glow_long']!.ground!.glow!;
    expect(hp_pct_per_s).toBe(0.04);
    expect(numbers.lost[2], dreamLine(numbers)).toBeLessThan(60);
  });

  it('whoever hops too early, as soon as his crust cracks, pays with a burn or two and not with a blow', () => {
    const hasty = { classId, level, gear, dodge: 1, hopsAfterMs: 500 };
    const numbers = dreamNumbers(dreamFights(content, DREAM, hasty, SEEDS), clodsOf(content));
    expect(numbers.won, dreamLine(numbers)).toBe(1);
    // One in a hundred: somebody on his way does not turn round in the middle of it.
    expect(numbers.marked / numbers.marks, dreamLine(numbers)).toBeLessThan(0.01);
    expect(numbers.lost[2], dreamLine(numbers)).toBeLessThan(60);
  });

  it('every flood has a crust in reach, the long one a second beside it, and in every fight there are both', () => {
    const { near_m, hop_m } = clodsOf(content);
    for (const { dodge } of BANDS) {
      const numbers = row(dodge);
      expect(numbers.farthestM, dreamLine(numbers)).toBeLessThanOrEqual(near_m + ROUNDING_M);
      expect(numbers.widestM, dreamLine(numbers)).toBeLessThanOrEqual(hop_m + ROUNDING_M);
      expect(numbers.floods / SEEDS.length, dreamLine(numbers)).toBeGreaterThanOrEqual(2);
      expect(numbers.long / SEEDS.length, dreamLine(numbers)).toBeGreaterThanOrEqual(1);
    }
  });

  it('two games: a warden stands on his crust and lacks the second, a mage left his behind', () => {
    const numbers = row(0.8);
    if (classId === 'class.warden') {
      expect(numbers.far, dreamLine(numbers)).toBe(0);
      expect(numbers.ownNineM, dreamLine(numbers)).toBeLessThan(1);
    } else {
      expect(numbers.far, dreamLine(numbers)).toBeGreaterThan(0.15);
      expect(numbers.ownHalfM, dreamLine(numbers)).toBeGreaterThan(2);
    }
    // Clods help out, they are not the rule: at least a third of all floods is stood on own crusts alone.
    expect(numbers.clod, dreamLine(numbers)).toBeLessThan(0.67);
  });
});

it('a warden needs his draughts: the text of the quest may say so', () => {
  const fight = { classId: 'class.warden', level: 20, dodge: 0.8, draughts: 0 };
  const numbers = dreamNumbers(dreamFights(content, DREAM, fight, SEEDS), clodsOf(content));
  expect(numbers.won, dreamLine(numbers)).toBeLessThan(0.7);
});

interface Circle {
  center: { x: number; z: number };
  radius: number;
}
/** Where the chains of events of a zone put creatures that strike, and where those go. */
function ofChains(zoneId: string) {
  const places: { place: string; at: Circle }[] = [];
  for (const { id, zone, steps, aftermaths } of content.events?.chains ?? []) {
    if (zone !== zoneId) continue;
    for (const [name, step] of Object.entries(steps)) {
      const add = (at: Circle) => places.push({ place: `${id} ${name}`, at });
      if (step.kind === 'douse')
        for (const center of step.object.points) add({ center, radius: step.guards.radius });
      else add(step.spawn);
      if (step.kind === 'defend') add({ center: step.target, radius: step.breach.radius_m });
    }
    for (const [name, { patrols = [] }] of Object.entries(aftermaths))
      for (const { spawn } of patrols) places.push({ place: `${id} ${name}`, at: spawn });
  }
  return places;
}

it('the places of dreams stay free: open cold ground, nobody who strikes within 20 m, nobody who stands there', () => {
  const dreams = Object.values(content.encounters!).filter(
    ({ object }) => object.model === 'warm_ground',
  );
  expect(dreams.map(({ id }) => id)).toEqual([DREAM]);
  for (const { id, arena, zone: zoneId } of dreams) {
    const zone = content.zones[zoneId]!;
    const { areas } = content.maps[zone.map!]!;
    const grid = navGridFor(content, zoneId);
    const hazards = hazardGridFor(content, zoneId);
    const { center, radius } = arena;
    let [all, open] = [0, 0];
    for (let dx = -radius; dx <= radius; dx += 0.5) {
      for (let dz = -radius; dz <= radius; dz += 0.5) {
        if (Math.hypot(dx, dz) > radius) continue;
        const [x, z] = [center.x + dx, center.z + dz];
        all += 1;
        if (isWalkable(grid, x, z)) open += 1;
        expect(hazards && hazardAt(hazards, x, z), `${id} burns at ${x}, ${z}`).toBeNull();
      }
    }
    expect(open / all, id).toBeGreaterThanOrEqual(0.985);
    /** From the edge of the arena to a circle or a rectangle (m). */
    const awayFrom = (spawn: Circle | { area: string }): number => {
      if ('center' in spawn) {
        const { x, z } = spawn.center;
        return Math.hypot(x - center.x, z - center.z) - spawn.radius;
      }
      const { x, z, width, depth } = areas.find(({ name }) => name === spawn.area)!;
      const out = (at: number, from: number, size: number) =>
        Math.max(from - at, 0, at - from - size);
      return Math.hypot(out(center.x, x, width), out(center.z, z, depth));
    };
    for (const spawn of zone.spawns) {
      const strikes = [spawn.mob, spawn.rare?.mob].some(
        (mob) => mob !== undefined && content.mobs[mob]!.ai.type === 'aggressive',
      );
      if (strikes) expect(awayFrom(spawn), `${id}: ${spawn.mob}`).toBeGreaterThan(20);
    }
    // Whoever fights here five times calls „Cizí oheň“ by being here: a raider beside the ring would throw fire that leaves no crust.
    for (const { place, at } of ofChains(zoneId))
      expect(awayFrom(at), `${id}: ${place}`).toBeGreaterThan(20);
    for (const { npc, x, z } of zone.npcs ?? []) {
      expect(Math.hypot(x - center.x, z - center.z), `${id}: ${npc}`).toBeGreaterThan(radius);
    }
  }
});
