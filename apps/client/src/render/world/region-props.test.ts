import { PROP_MODELS, type MapProp, type PropModel } from '@ronnage/content-schema';
import type { Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { TOWN_MODELS } from '../town/town-models';
import { DEFAULT_PROP_SIZE, GLOW_ATTRIBUTE, buildProps, propBaseY, propPrimitives } from '../props';

/** M6.3 town models are drawn by render/town, never by the generic props. */
const NEW_MODELS: PropModel[] = PROP_MODELS.slice(PROP_MODELS.indexOf('waystone')).filter(
  (model) => !TOWN_MODELS.has(model) && model !== 'fame_totem', // `fame-totems.ts`
);

describe('M6.2 prop stand-ins (§3.6, §10.6)', () => {
  it('every new sized model has procedural parts (waterfall is drawn elsewhere)', () => {
    for (const model of NEW_MODELS) {
      if (['tree_dead', 'tree_twisted', 'tree_birch', 'reeds'].includes(model)) continue;
      const prop: MapProp = { model, x: 0, z: 0, rot: 0, scale: 1 };
      const parts = propPrimitives(prop, 3);
      if (model === 'waterfall') expect(parts).toEqual([]);
      else expect(parts.length, model).toBeGreaterThan(0);
      for (const part of parts) part.geometry.dispose();
    }
  });

  it('parts stay within a sane box of the model size', () => {
    for (const model of [
      'waystone',
      'fortress_tower',
      'tent',
      'statue_stag',
      'tree_giant',
    ] as const) {
      const size = DEFAULT_PROP_SIZE[model];
      const parts = propPrimitives({ model, x: 0, z: 0, rot: 0, scale: 1 }, 1);
      for (const part of parts) {
        part.geometry.computeBoundingBox();
        const box = part.geometry.boundingBox!;
        expect(box.max.y, model).toBeLessThanOrEqual(size.height * 1.1);
        expect(box.min.y, model).toBeGreaterThanOrEqual(-2.5);
        part.geometry.dispose();
      }
    }
  });

  it('glowing parts carry the glow attribute in the merged mesh', () => {
    const props = buildProps(
      {
        id: 'map.t',
        source: 't.tmj',
        width_m: 8,
        depth_m: 8,
        ground: { cell_size_m: 8, cols: 1, rows: 1, palette: ['grass'], runs: [1, 0] },
        spawns: [],
        areas: [],
        props: [
          { model: 'campfire', x: 2, z: 2, rot: 0, scale: 1 },
          { model: 'waystone', x: 5, z: 5, rot: 0, scale: 1 },
        ],
      },
      () => 0,
    );
    const mesh = props.byModel.get('campfire')?.[0] as Mesh;
    const glow = mesh.geometry.getAttribute(GLOW_ATTRIBUTE).array as Float32Array;
    expect([...glow].some((value, i) => i % 4 === 3 && value === 3)).toBe(true);
    props.dispose();
  });

  it('bridges rest on their banks (0 in the flat valley)', () => {
    const bridge: MapProp = { model: 'bridge', x: 10, z: 10, rot: 0, scale: 1, width: 10 };
    expect(propBaseY(bridge, () => 0)).toBe(0);
    expect(propBaseY(bridge, (x) => (x > 10 ? 4 : 3))).toBe(4);
    expect(propBaseY({ model: 'house', x: 1, z: 1, rot: 0, scale: 1 }, () => 2)).toBeCloseTo(1.95);
  });
});
