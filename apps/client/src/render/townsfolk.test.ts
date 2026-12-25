/**
 * M6.3 (docs/milestones/M6.3.md §17.5): the market people of the real content. Reads the content bundle
 * (`pnpm content:build`): a stall is open only with a seller, sellers stand behind the counter.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { MapProp, Townsfolk as TownsfolkEntry } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { DEFAULT_RENDER_QUALITY } from './render-quality';
import { propSize } from './props';
import { PropSink, TOWN_OWNER_ATTRIBUTE } from './town/prop-sink';
import { ON_WALLS, addSmallProp, stallAttended } from './town/small-props';
import { planTownBuildings, planTownSectors, wallOwner } from './town/town-plan';
import {
  chooseTownsfolk,
  firstTalks,
  HIGH_TOWNSFOLK,
  KEEP_M,
  MEDIUM_TOWNSFOLK,
  sellersOf,
  TOWNSFOLK_M,
  townsfolkCount,
} from './townsfolk';

describe('townsfolk (M6.3)', () => {
  it('follows the preset: high six, medium four, low nobody', () => {
    expect(townsfolkCount(DEFAULT_RENDER_QUALITY)).toBe(HIGH_TOWNSFOLK);
    expect(townsfolkCount({ models: true, maxAnimatedFigures: 24 })).toBe(MEDIUM_TOWNSFOLK);
    expect(townsfolkCount({ models: false, maxAnimatedFigures: 60 })).toBe(0);
  });

  it('takes the nearest within reach and keeps a shown one a little longer', () => {
    const far = TOWNSFOLK_M + 5;
    expect(chooseTownsfolk([10, far, 3, 2], () => false, 2)).toEqual([3, 2]);
    expect(chooseTownsfolk([10, far, 3, 2], () => true, 9)).toEqual([3, 2, 0, 1]);
    // Nobody blinks out for a step of the player, only for a real walk.
    expect(chooseTownsfolk([10, 10 - KEEP_M + 1], (i) => i === 0, 1)).toEqual([0]);
    expect(chooseTownsfolk([10, 10 - KEEP_M - 1], (i) => i === 0, 1)).toEqual([1]);
    expect(chooseTownsfolk([10], () => true, 0)).toEqual([]);
  });

  it('gives the places to the sellers first', () => {
    const sells = (i: number) => i === 0 || i === 3;
    expect(chooseTownsfolk([20, 3, 2, 30], () => false, 3, sells)).toEqual([0, 3, 2]);
    expect(chooseTownsfolk([TOWNSFOLK_M + 9, 3], () => false, 2, sells)).toEqual([1]);
  });

  it('lets a pair take turns', () => {
    expect(new Set([1, 8, 15].map(firstTalks)).size).toBe(2);
  });
});

const BUNDLE_URL = new URL('../../../../content/dist/content.bundle.json', import.meta.url);

describe.skipIf(!existsSync(BUNDLE_URL))('the market of Kotvín', () => {
  const bundle = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as {
    maps: Record<string, { props: MapProp[] }>;
    zones: Record<string, { npcs: { x: number; z: number }[] }>;
    visuals: { world: { townsfolk?: TownsfolkEntry[] } };
  };
  const props = bundle.maps['map.greenhollow']!.props;
  const stalls = props.filter((prop) => prop.model === 'market_stall');
  const folk = bundle.visuals.world.townsfolk ?? [];
  const people = [...bundle.zones['zone.greenhollow']!.npcs, ...folk];
  /** Point in the space of a stall: +z = towards the customer. */
  const local = (stall: MapProp, x: number, z: number) => {
    const [dx, dz] = [x - stall.x, z - stall.z];
    return {
      x: dx * Math.cos(stall.rot) - dz * Math.sin(stall.rot),
      z: dx * Math.sin(stall.rot) + dz * Math.cos(stall.rot),
    };
  };

  it('has four open stalls on the square, the others are covered', () => {
    // M6.5: Nela moved into the street to Horní brána. A fifth seller would be one more than `medium` draws.
    const square = stalls.filter((stall) => stall.z < 1385);
    expect(square.filter((stall) => stallAttended(stall, people))).toHaveLength(4);
    expect(square.length).toBeGreaterThan(5);
    // The three of the quay sell the catch.
    expect(stalls.filter((s) => s.z >= 1385).every((s) => stallAttended(s, people))).toBe(true);
    expect(stallAttended(stalls[0]!, undefined)).toBe(true);
  });

  it('never shows an open stall without its seller, on any preset, wherever the player walks', () => {
    const residents = bundle.zones['zone.greenhollow']!.npcs;
    const sells = sellersOf(folk, props);
    expect(sells.filter(Boolean)).toHaveLength(6);
    const near = (stall: MapProp, x: number, z: number) =>
      Math.hypot(stall.x - x, stall.z - z) <= TOWNSFOLK_M;
    for (const count of [HIGH_TOWNSFOLK, MEDIUM_TOWNSFOLK]) {
      const empty: string[] = [];
      let shown: number[] = [];
      // Across the town and back in lines of 4 m, so everybody shown before may keep the place.
      for (let z = 1236; z <= 1440; z += 4) {
        for (let k = 0; k <= 45; k++) {
          const x = (z / 4) % 2 === 0 ? 436 + k * 4 : 616 - k * 4;
          const before = shown;
          shown = chooseTownsfolk(
            folk.map((f) => Math.hypot(f.x - x, f.z - z)),
            (i) => before.includes(i),
            count,
            (i) => sells[i] === true,
          );
          const drawn = [...residents, ...shown.map((i) => folk[i]!)];
          for (const stall of stalls) {
            if (near(stall, x, z) && stallAttended(stall, people) && !stallAttended(stall, drawn)) {
              empty.push(`${stall.x}/${stall.z} from ${x}/${z}`);
            }
          }
        }
      }
      expect(empty, `${count} figures`).toEqual([]);
    }
    // `low` draws no townsfolk: open there are only the stalls of residents.
    expect(stalls.filter((stall) => stallAttended(stall, residents)).length).toBeLessThan(5);
  });

  it('puts every seller behind the counter, looking at the customer', () => {
    const sellers = folk.filter(({ x, z }) =>
      stalls.some((s) => Math.hypot(s.x - x, s.z - z) < 1.2),
    );
    expect(sellers.length).toBeGreaterThanOrEqual(6);
    for (const { id, x, z, face } of sellers) {
      const stall = stalls.find((s) => Math.hypot(s.x - x, s.z - z) < 1.2);
      expect(stall, id).toBeDefined();
      const at = local(stall!, x, z);
      expect(at.z, id).toBeLessThan(-0.45);
      expect(at.z, id).toBeGreaterThan(-propSize(stall!).depth / 2 + 0.15);
      expect(local(stall!, face.x, face.z).z, id).toBeGreaterThan(3);
    }
  });

  it('has people at the square and at the quay for every preset that has any', () => {
    for (const [x, z] of [
      [511, 1300],
      [532, 1395],
    ] as const) {
      const near = folk.filter((f) => Math.hypot(f.x - x, f.z - z) <= 32);
      expect(near.length).toBeGreaterThanOrEqual(MEDIUM_TOWNSFOLK + 1);
    }
    // The hands of the quay have a job (or each other) before them and leave the way along it free.
    const hands = folk.filter(({ x, z }) => z > 1390 && x < 566);
    expect(hands).toHaveLength(5);
    for (const { id, x, z, face } of hands) {
      expect(Math.hypot(face.x - x, face.z - z), id).toBeLessThan(2.4);
      expect(
        props.some((p) => p.model !== 'quay_wall' && Math.hypot(p.x - x, p.z - z) < 0.6),
        id,
      ).toBe(false);
      expect(z, id).toBeLessThan(1402.8);
    }
  });

  it('ties everything that hangs on a wall to its building', () => {
    const sectors = planTownSectors(props);
    const ownerAt = wallOwner(sectors);
    const plans = planTownBuildings(sectors);
    const mounted = props.filter((prop) => ON_WALLS.has(prop.model));
    expect(mounted.length).toBeGreaterThan(3);
    for (const prop of mounted) {
      const id = ownerAt(prop.x, prop.z);
      expect(id, `${prop.style} at ${prop.x}/${prop.z}`).toBeGreaterThan(0);
      const owner = [...plans.values()].find((plan) => plan.id === id)!;
      expect(Math.hypot(owner.prop.x - prop.x, owner.prop.z - prop.z)).toBeLessThan(10);
      const sink = new PropSink();
      const ground = { heightAt: () => 0, waterLevelAt: () => Number.NaN, ownerAt };
      expect(addSmallProp(sink, prop, 'near', ground)).toBe(true);
      const owners = sink.build()!.getAttribute(TOWN_OWNER_ATTRIBUTE).array;
      expect(new Set(owners)).toEqual(new Set([id]));
    }
  });
});
