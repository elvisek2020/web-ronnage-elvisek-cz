import type { MapProp, PropModel, PropStyle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { PropSink, TOWN_GLOW_ATTRIBUTE, plateGeometry } from './prop-sink';
import { addSmallProp, smallPropBaseY, stallGoods } from './small-props';
import { TOWN_MOTION_KINDS } from './town-animation';
import { TOWN_SMALL_MODELS } from './town-models';

const prop = (
  model: PropModel,
  x: number,
  z: number,
  style?: PropStyle,
  extra: Partial<MapProp> = {},
): MapProp => ({ model, x, z, rot: 0, scale: 1, ...(style ? { style } : {}), ...extra });

const GROUND = { heightAt: () => 2, waterLevelAt: () => -1 };
/** Models of release R2: no map has them, nobody draws them. */
const LATER: ReadonlySet<PropModel> = new Set<PropModel>(['salt_pan', 'shipwreck']);
/** Written into the kit as a whole (`stone-dressing.ts`). */
const OF_STONE: ReadonlySet<PropModel> = new Set<PropModel>(['planter']);
const STYLES: Partial<Record<PropModel, PropStyle[]>> = {
  boat: ['boat_small', 'boat_sail', 'boat_upturned', 'boat_buoys'],
  garden_bed: ['wheat', 'cabbage', 'flowers'],
  clutter: [
    'barrels',
    'crates',
    'sacks',
    'fish',
    'nets',
    'ropes',
    'trough',
    'pigeons',
    'cat',
    'cargo',
    'firewood',
    'buoys',
    'ship_timber',
    'inn_table',
    'notice_board',
    'barrel_stack',
    'timber_stack',
  ],
  shop_sign: ['sign_weapons', 'sign_armour', 'sign_potions', 'sign_inn', 'sign_trade'],
};
/** Optional styles (`OPTIONAL_PROP_STYLES_OF`) this layer draws. */
const EXTRA: Partial<Record<PropModel, PropStyle[]>> = {
  wagon: ['flowers', 'handcart'],
  clothes_line: ['pennants'],
};
const SAMPLES: MapProp[] = [...TOWN_SMALL_MODELS]
  .filter((model) => !LATER.has(model) && !OF_STONE.has(model))
  .flatMap((model) =>
    [...(STYLES[model] ?? [undefined]), ...(EXTRA[model] ?? [])].map((style) =>
      prop(model, 500, 1300, style),
    ),
  );

function geometryOf(p: MapProp, detail: 'near' | 'far' | 'low') {
  const sink = new PropSink();
  addSmallProp(sink, p, detail, GROUND);
  return sink.build();
}

describe('small props of the town (M6.3 §6.3)', () => {
  it('draws every small model of R1 with finite, unit-normal geometry', () => {
    for (const sample of SAMPLES) {
      const name = `${sample.model} ${sample.style ?? ''}`;
      const geometry = geometryOf(sample, 'near');
      expect(geometry, name).not.toBeNull();
      if (!geometry) continue;
      for (const key of ['position', 'normal', 'color', 'townMotion', 'townPivot', 'townAxis']) {
        const { array } = geometry.getAttribute(key);
        expect(Array.prototype.every.call(array, Number.isFinite), `${name} ${key}`).toBe(true);
      }
      const normal = geometry.getAttribute('normal');
      for (let i = 0; i < normal.count; i++) {
        const length = Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i));
        expect(length, name).toBeCloseTo(1, 3);
      }
      const index = geometry.getIndex();
      expect(Math.max(...(index?.array ?? []))).toBeLessThan(normal.count);
    }
  });

  it('keeps the triangle limits: one prop near and far', () => {
    for (const sample of SAMPLES) {
      const near = (geometryOf(sample, 'near')?.getIndex()?.count ?? 0) / 3;
      const far = (geometryOf(sample, 'far')?.getIndex()?.count ?? 0) / 3;
      const name = `${sample.model} ${sample.style ?? ''}`;
      expect(near, name).toBeLessThanOrEqual(1700);
      expect(far, name).toBeLessThanOrEqual(sample.model === 'fountain' ? 620 : 460);
      expect(far, name).toBeLessThan(near);
    }
    // The town has about a hundred lamp posts.
    expect((geometryOf(prop('lamp_post', 1, 2), 'near')?.getIndex()?.count ?? 0) / 3).toBeLessThan(
      230,
    );
    expect((geometryOf(prop('lamp_post', 1, 2), 'far')?.getIndex()?.count ?? 0) / 3).toBeLessThan(
      40,
    );
  });

  it('keeps everything that blocks the way on the low preset', () => {
    for (const model of ['fountain', 'market_stall', 'crane', 'hedge'] as const) {
      expect(geometryOf(prop(model, 5, 5), 'low'), model).not.toBeNull();
    }
    expect(geometryOf(prop('garden_bed', 5, 5, 'flowers'), 'low')).not.toBeNull();
    expect(geometryOf(prop('clutter', 5, 5, 'sacks'), 'low')).toBeNull();
    expect(geometryOf(prop('clothes_line', 5, 5), 'low')).toBeNull();
    expect(geometryOf(prop('clothes_line', 5, 5, 'pennants'), 'low')).not.toBeNull();
  });

  it('draws nothing for models of a later release and of the kit', () => {
    for (const model of [...LATER, ...OF_STONE]) {
      expect(addSmallProp(new PropSink(), prop(model, 1, 1), 'near', GROUND), model).toBe(false);
    }
  });

  it('covers a stall nobody serves: no goods, the awning rolled up (M6.3)', () => {
    const stall = prop('market_stall', 512, 1300);
    const triangles = (people: { x: number; z: number }[], detail: 'near' | 'far') => {
      const sink = new PropSink();
      addSmallProp(sink, stall, detail, { ...GROUND, people });
      return sink.triangleCount;
    };
    const seller = [{ x: 512, z: 1299.4 }];
    expect(triangles([], 'near')).toBeGreaterThan(100);
    expect(triangles([], 'near')).toBeLessThan(triangles(seller, 'near'));
    expect(triangles([], 'far')).toBeLessThan(260);
    expect(triangles([{ x: 520, z: 1300 }], 'near')).toBe(triangles([], 'near'));
  });

  it('is a function of the position, not of the order', () => {
    const a = geometryOf(prop('market_stall', 512, 1300), 'near')?.getAttribute('color').array;
    const b = geometryOf(prop('market_stall', 512, 1300), 'near')?.getAttribute('color').array;
    expect(a).toEqual(b);
    const other = geometryOf(prop('market_stall', 531, 1300), 'near')?.getAttribute('color').array;
    expect(other).not.toEqual(a);
  });

  it('floats boats on the water and stands the rest on the ground', () => {
    expect(smallPropBaseY(prop('boat', 1, 1, 'boat_small'), GROUND)).toBeCloseTo(-1.05, 5);
    expect(smallPropBaseY(prop('lamp_post', 1, 1), GROUND)).toBe(2);
    expect(smallPropBaseY(prop('boat', 1, 1, 'boat_upturned'), GROUND)).toBeCloseTo(1.97, 5);
    const dry = { heightAt: () => 2, waterLevelAt: () => Number.NaN };
    expect(smallPropBaseY(prop('boat', 1, 1, 'boat_small'), dry)).toBe(2);
    const boat = geometryOf(prop('boat', 1, 1, 'boat_small'), 'near')?.getAttribute('townMotion');
    // The whole boat rides the water as one body.
    const kinds = new Set(Array.from({ length: boat?.count ?? 0 }, (_, i) => boat?.getX(i)));
    expect([...kinds]).toEqual([TOWN_MOTION_KINDS.bob]);
  });

  it('turns pivots and axes of moving parts with the prop', () => {
    const sign = geometryOf(prop('shop_sign', 10, 20, 'sign_inn', { rot: Math.PI / 2 }), 'near');
    const motion = sign?.getAttribute('townMotion');
    const axis = sign?.getAttribute('townAxis');
    const pivot = sign?.getAttribute('townPivot');
    const i = Array.from({ length: motion?.count ?? 0 }, (_, k) => k).find(
      (k) => motion?.getX(k) === TOWN_MOTION_KINDS.swing,
    );
    expect(i).toBeDefined();
    // Local +z (away from the wall) points to world +x.
    expect(axis?.getX(i ?? 0)).toBeCloseTo(1, 5);
    expect(axis?.getZ(i ?? 0)).toBeCloseTo(0, 5);
    expect(pivot?.getX(i ?? 0)).toBeCloseTo(10, 4);
  });

  it('lets only the lamp glass glow', () => {
    const lamp = geometryOf(prop('lamp_post', 1, 2), 'near');
    const glow = Array.from(lamp?.getAttribute(TOWN_GLOW_ATTRIBUTE).array ?? []);
    expect(glow.some((value) => value > 0)).toBe(true);
    expect(glow.filter((value) => value > 0).length).toBeLessThan(glow.length / 4);
  });

  it('sells fish on the quay only', () => {
    expect(stallGoods({ x: 470, z: 1393 })).toBe('fish');
    for (let x = 500; x < 540; x += 3) expect(stallGoods({ x, z: 1300 })).not.toBe('fish');
  });

  it('builds outward plates whatever the winding of the outline', () => {
    const square = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const;
    for (const outline of [square, [...square].reverse()]) {
      const geometry = plateGeometry(outline, 0.2);
      const position = geometry.getAttribute('position');
      const normal = geometry.getAttribute('normal');
      for (let i = 0; i < position.count; i++) {
        const out =
          position.getX(i) * normal.getX(i) +
          position.getY(i) * normal.getY(i) +
          position.getZ(i) * normal.getZ(i);
        expect(out).toBeGreaterThan(0);
      }
    }
  });
});
