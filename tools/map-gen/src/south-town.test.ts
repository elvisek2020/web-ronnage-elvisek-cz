/**
 * M6.3 §11 "Generator", the plan of Kotvín (docs/milestones/M6.3.md §4.4, §5.1): footprints, streets,
 * gates, doors and the small props on the generated map. Reachability and roads: south-routes.test.
 */
import { OPTIONAL_PROP_STYLES_OF, PROP_STYLES_OF, type PropModel } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { distanceToRect, GROUND_INDEX } from './canvas';
import {
  floodFrom,
  EAST_BUILDINGS,
  generateGreenhollow,
  WEST_BUILDINGS,
  insideWalls,
  OUTSKIRT_BUILDINGS,
  PIER_END_Z,
  PIERS_X,
  QUAY_EDGE_Z,
  SOUTH_NPC_POINTS,
  SOUTH_QUEST_POINTS,
  SOUTH_RESPAWN_POINTS,
  TOWN_GATES,
  TOWN_HOUSES,
  TOWN_SHEDS,
  TOWN_SPECIAL,
  TOWN_STALLS,
  TOWN_STREETS,
  TOWN_WALL_LINES,
  type GeneratedMap,
  type Point,
  type Rect,
} from './index';
import { doorOf } from './south-dressing';
import { BLOCKING_GOODS, SQUARE_APRONS } from './south-goods';
import { solidFootprint } from './south-solid';

const BUILDINGS = [...TOWN_SPECIAL, ...TOWN_HOUSES, ...TOWN_SHEDS, ...OUTSKIRT_BUILDINGS];
/** Small props that block (§4.4); everything else of `small-props` is visual. */
const BLOCKING = new Set(['fountain', 'market_stall', 'crane', 'garden_bed', 'hedge', 'planter']);

let generated: GeneratedMap;
let reached: Uint8Array;
const open = (x: number, z: number) => reached[generated.canvas.indexAt(x, z)] === 1;
const props = (model: string) => generated.south.props.filter((prop) => prop.model === model);

beforeAll(() => {
  generated = generateGreenhollow();
  reached = floodFrom(generated.canvas, generated.canvas.indexAt(60, 140));
}, 120_000);

const overlap = (a: Rect, b: Rect) =>
  Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 1e-9 &&
  Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0) > 1e-9;

describe('Kotvín: the plan', () => {
  it('has 17 streets, 93 houses, 11 named buildings, 17 sheds and an open sea side', () => {
    expect(TOWN_STREETS).toHaveLength(17);
    expect(TOWN_HOUSES).toHaveLength(93);
    expect(TOWN_SPECIAL).toHaveLength(11);
    expect(TOWN_SHEDS).toHaveLength(17);
    expect(TOWN_WALL_LINES).toHaveLength(2);
    expect(new Set(BUILDINGS.map(({ id }) => id)).size).toBe(BUILDINGS.length);
  });

  it('has no overlapping buildings and none on a street or under a stall', () => {
    BUILDINGS.forEach((a, i) => {
      for (const b of BUILDINGS.slice(i + 1)) {
        expect(overlap(a.area, b.area), `${a.id} / ${b.id}`).toBe(false);
      }
      for (const { name, area } of TOWN_STREETS) {
        expect(overlap(a.area, area), `${a.id} on ${name}`).toBe(false);
      }
      for (const stall of TOWN_STALLS) expect(overlap(a.area, stall.area), a.id).toBe(false);
    });
  });
});

describe('Kotvín: on the map', () => {
  it('keeps every street and gate open: 4.5 m between houses, 3 m where goods stand', () => {
    let total = 0;
    let narrow = 0;
    for (const { name, area } of TOWN_STREETS) {
      const alongX = area.x1 - area.x0 >= area.z1 - area.z0;
      const length = alongX ? area.x1 - area.x0 : area.z1 - area.z0;
      const width = alongX ? area.z1 - area.z0 : area.x1 - area.x0;
      for (let s = 0.25; s < length; s += 0.5) {
        const at = (w: number): [number, number] =>
          alongX ? [area.x0 + s, area.z0 + w] : [area.x0 + w, area.z0 + s];
        // Corners of the street rects behind the slanted walls are no street.
        if (!insideWalls(...at(0.5)) || !insideWalls(...at(width - 0.5))) continue;
        let free = 0;
        for (let w = 0.25; w < width; w += 0.5) if (open(...at(w))) free += 0.5;
        // The ends run into the gateways and under the wall towers.
        if (s > 4 && s < length - 4) {
          const where = `${name} at ${at(width / 2).join(', ')}`;
          expect(free, where).toBeGreaterThanOrEqual(3);
          total++;
          if (free < 4.5) narrow++;
        }
      }
    }
    // Goods are solid since the walkability audit; the way past them is short.
    expect(narrow / total).toBeLessThan(0.12);
    for (const gate of TOWN_GATES) {
      const alongX = gate.out === 'n' || gate.out === 's';
      for (const through of [-1.75, -0.75, 0.25, 1.25]) {
        let free = 0;
        for (let w = -6.75; w < 7; w += 0.5) {
          const x = gate.at.x + (alongX ? w : through);
          const z = gate.at.z + (alongX ? through : w);
          if (open(x, z)) free += 0.5;
        }
        expect(free, `${gate.id} at ${through}`).toBeGreaterThanOrEqual(6);
      }
    }
  });

  it('leaves every door free and reachable', () => {
    for (const building of [...TOWN_SPECIAL, ...TOWN_HOUSES]) {
      const door = doorOf(building);
      for (const [dx, dz] of [
        [0, 0],
        [0.5, 0],
        [-0.5, 0],
        [0, 0.5],
        [0, -0.5],
      ] as const) {
        const where = `${building.id} (${door.x + dx}, ${door.z + dz})`;
        expect(open(door.x + dx, door.z + dz), where).toBe(true);
      }
    }
  });

  it('keeps blocking props 1.5 m away from people, quest objects and the axis of the streets', () => {
    const spots: Point[] = [
      ...Object.values(SOUTH_NPC_POINTS),
      ...Object.values(SOUTH_QUEST_POINTS).flat(),
      ...SOUTH_RESPAWN_POINTS.map(({ point }) => point),
    ];
    for (const prop of generated.south.props) {
      if (!BLOCKING.has(prop.model) && !(prop.style && BLOCKING_GOODS.has(prop.style))) continue;
      const turned = Math.abs(prop.rotationDeg ?? 0) === 90;
      const width = (turned ? prop.depth : prop.width) ?? 2;
      const depth = (turned ? prop.width : prop.depth) ?? 2;
      const area: Rect = {
        x0: prop.x - width / 2,
        x1: prop.x + width / 2,
        z0: prop.z - depth / 2,
        z1: prop.z + depth / 2,
      };
      for (const spot of spots) {
        // The fish stalls are the counter of their keeper.
        const min = prop.model === 'market_stall' ? 1 : 1.5;
        expect(
          distanceToRect(area, spot.x, spot.z),
          `${prop.model} (${prop.x}, ${prop.z}) at (${spot.x}, ${spot.z})`,
        ).toBeGreaterThanOrEqual(min);
      }
      if (prop.model === 'fountain' || prop.model === 'market_stall') continue;
      for (const { name, area: street } of TOWN_STREETS) {
        if (name === 'Kotevní náměstí' || name === 'Nábřeží') continue;
        const alongX = street.x1 - street.x0 >= street.z1 - street.z0;
        const mid = alongX ? (street.z0 + street.z1) / 2 : (street.x0 + street.x1) / 2;
        const axis: Rect = alongX
          ? { x0: street.x0, x1: street.x1, z0: mid - 1.5, z1: mid + 1.5 }
          : { x0: mid - 1.5, x1: mid + 1.5, z0: street.z0, z1: street.z1 };
        expect(overlap(area, axis), `${prop.model} (${prop.x}, ${prop.z}) on ${name}`).toBe(false);
      }
    }
  });

  it('writes town props with their style and storeys, after every prop of the north', () => {
    const { props: coast } = generated.south;
    expect(props('town_house')).toHaveLength(
      TOWN_HOUSES.length +
        [...TOWN_SPECIAL, ...OUTSKIRT_BUILDINGS, ...WEST_BUILDINGS, ...EAST_BUILDINGS].filter(
          ({ model }) => model === 'town_house',
        ).length,
    );
    for (const prop of coast) {
      const optional = (OPTIONAL_PROP_STYLES_OF as Partial<Record<string, readonly string[]>>)[
        prop.model
      ];
      if (optional) {
        if (prop.style) expect(optional).toContain(prop.style);
        continue;
      }
      const styles = (PROP_STYLES_OF as Partial<Record<string, readonly string[]>>)[prop.model];
      expect(prop.style === undefined, prop.model).toBe(styles === undefined);
      if (styles) expect(styles).toContain(prop.style);
      expect(prop.storeys !== undefined, prop.model).toBe(prop.model === 'town_house');
    }
  });

  it('walls the blocked footing of every pier without a gap and never stands on the way', () => {
    const { canvas } = generated;
    for (const x of PIERS_X) {
      const around = props('quay_wall').filter(
        (p) => Math.abs(p.x - x) < 5 && p.z > QUAY_EDGE_Z + 2 && p.depth === 1.1,
      );
      const end = around.filter((p) => p.x === x);
      expect(end).toHaveLength(1);
      for (const side of [-1, 1]) {
        const pieces = around
          .filter((p) => Math.sign(p.x - x) === side)
          .map((p) => [p.z - (p.width ?? 0) / 2, p.z + (p.width ?? 0) / 2] as const)
          .sort((a, b) => a[0] - b[0]);
        expect(pieces[0]?.[0]).toBeCloseTo(QUAY_EDGE_Z + 2, 1);
        expect(pieces.at(-1)?.[1]).toBeCloseTo(PIER_END_Z, 1);
        pieces.slice(1).forEach((piece, i) => expect(piece[0]).toBeCloseTo(pieces[i]![1], 1));
      }
      // The deck itself stays open up to its end; the kerb is blocked.
      for (let z = QUAY_EDGE_Z + 2.25; z < PIER_END_Z; z += 0.5) {
        expect(open(x - 2.75, z) && open(x + 2.75, z), `${x}, ${z}`).toBe(true);
        expect(canvas.blocked[canvas.indexAt(x - 3.25, z)]).toBe(1);
        expect(canvas.blocked[canvas.indexAt(x + 3.25, z)]).toBe(1);
      }
    }
  });

  it('dresses the town in measure and puts nothing visual into a wall', () => {
    expect(props('lamp_post').length).toBeGreaterThan(80);
    expect(props('lamp_post').length).toBeLessThan(150);
    const lines = props('clothes_line').filter((p) => insideWalls(p.x, p.z));
    expect(lines.filter((p) => p.style !== 'pennants').length).toBeLessThanOrEqual(8);
    expect(lines.filter((p) => p.style === 'pennants').length).toBeGreaterThanOrEqual(3);
    for (const model of ['lamp_post', 'clutter']) {
      for (const { x, z, style } of props(model)) {
        if (style === 'cat') continue; // it sleeps on a garden wall
        if (style && BLOCKING_GOODS.has(style)) continue; // below
        if (solidFootprint({ model: model as PropModel, style })) continue; // south-solid.test.ts
        expect(
          generated.canvas.blocked[generated.canvas.indexAt(x, z)],
          `${model} (${x}, ${z})`,
        ).toBe(0);
      }
    }
  });

  it('paves the square up to its houses and blocks the big goods', () => {
    const { canvas } = generated;
    for (const { x0, z0, x1, z1 } of SQUARE_APRONS)
      for (let x = x0 + 0.25; x < x1; x += 0.5)
        for (let z = z0 + 0.25; z < z1; z += 0.5) {
          const index = canvas.indexAt(x, z);
          if (!canvas.blocked[index]) expect(canvas.ground[index]).toBe(GROUND_INDEX.cobble);
        }
    const goods = props('clutter').filter((p) => p.style && BLOCKING_GOODS.has(p.style));
    for (const style of BLOCKING_GOODS)
      expect(goods.filter((p) => p.style === style).length, style).toBeGreaterThanOrEqual(2);
    for (const { x, z } of goods) expect(canvas.blocked[canvas.indexAt(x, z)]).toBe(1);
  });
});
