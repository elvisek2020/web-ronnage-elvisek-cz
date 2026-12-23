import type { MapProp } from '@ronnage/content-schema';
import { decodeHeightField, heightFieldAt } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { heightFogAmount } from '../atmosphere/height-fog';
import { encodeHeightField, hillsScene } from '../scene-fixture';
import { decodeGround } from '../terrain';
import { CONTACT_DARKEN, bakeContactShadow, contactFactor } from './contact-shadow';
import { buildRingArrays, buildRingForest, ringHeight } from './mountain-ring';
import { createReliefFieldAt, reliefWeightAt, reliefWeights, terraced } from './rock-relief';
import { treeScale } from './scatter-layer';
import { createTerrainHeights } from './terrain-heights';
import { softWater } from './shore-soft';
import { softShoreDepth } from './water-surfaces';
import { softNormals } from './vegetation-models';
import { IcosahedronGeometry } from 'three';

/** A 128 m field with a steep cone (slope ~2) in the middle and flat ground around it. */
function coneScene() {
  const scene = hillsScene();
  const cone = (x: number, z: number) => Math.max(0, 60 - Math.hypot(x - 64, z - 64) * 2);
  return { ...scene, height: encodeHeightField(33, 33, 4, cone), props: [] as MapProp[] };
}

describe('round 2 rock relief (M6.2 §10.2)', () => {
  it('terraces into ledges with a riser in the middle of each step', () => {
    expect(terraced(5, 10, 0)).toBeCloseTo(5, 5);
    expect(terraced(2, 10, 0)).toBe(0);
    expect(terraced(8, 10, 0)).toBe(10);
    // Monotone.
    let previous = -Infinity;
    for (let h = 0; h < 40; h += 0.25) {
      const t = terraced(h, 9, 1.3);
      expect(t).toBeGreaterThanOrEqual(previous - 1e-9);
      previous = t;
    }
  });

  it('reshapes only steep ground, keeps flat ground and the water shore exact', () => {
    const scene = coneScene();
    const field = decodeHeightField(scene.height);
    const ground = decodeGround(scene);
    const relief = reliefWeights(field, ground, []);
    // Cone flank: steep → weight; flat west and the cone tip (flat top) → none.
    expect(reliefWeightAt(relief, 64 + 15, 64)).toBeGreaterThan(0.3);
    expect(reliefWeightAt(relief, 8, 100)).toBe(0);
    const fieldAt = createReliefFieldAt(field, relief);
    expect(fieldAt(8, 100)).toBe(heightFieldAt(field, 8, 100));
    // The stream (water x 30–33) and its banks stay exact.
    expect(fieldAt(31.5, 60)).toBe(heightFieldAt(field, 31.5, 60));
    // On the flank the relief changes the height somewhere (ledges, warp).
    let changed = 0;
    for (let a = 0; a < 64; a++) {
      const x = 64 + Math.cos(a) * 15;
      const z = 64 + Math.sin(a) * 15;
      if (Math.abs(fieldAt(x, z) - heightFieldAt(field, x, z)) > 0.5) changed++;
    }
    expect(changed).toBeGreaterThan(8);
  });

  it('is part of the client height model (fieldAt) with the raw field alongside', () => {
    const heights = createTerrainHeights(coneScene());
    expect(heights.rockAt(64 + 15, 64)).toBeGreaterThan(0.3);
    expect(heights.rockAt(8, 100)).toBe(0);
    expect(heights.rawFieldAt(8, 100)).toBe(heights.fieldAt(8, 100));
  });
});

describe('round 2 contact shadows', () => {
  it('darken the ground at a footprint edge and fade out', () => {
    const house: MapProp = { model: 'house', x: 20, z: 20, rot: 0, scale: 1, width: 8, depth: 6 };
    const contact = bakeContactShadow([house], 64, 64, 1);
    // Just outside the long side (x 16..24, z 17..23).
    expect(contactFactor(contact, 20, 23)).toBeLessThan(1 - CONTACT_DARKEN * 0.3);
    expect(contactFactor(contact, 20, 22)).toBeCloseTo(1 - CONTACT_DARKEN, 5);
    expect(contactFactor(contact, 20, 40)).toBe(1);
    // Vegetation never darkens (the scatter draws it).
    const tree: MapProp = { model: 'tree_oak', x: 40, z: 40, rot: 0, scale: 1 };
    expect(contactFactor(bakeContactShadow([tree], 64, 64, 1), 40, 40)).toBe(1);
  });
});

describe('round 2 mountain ring', () => {
  it('steps the massif back behind the start town (calm foothills)', () => {
    let calmer = 0;
    for (let d = 120; d <= 240; d += 20) {
      if (ringHeight(300, -d, d, 40, 0, -1, 1) < ringHeight(300, -d, d, 40, 0, -1, 0)) calmer++;
    }
    expect(calmer).toBeGreaterThan(4);
  });

  it('grows a conifer forest low on gentle ring faces', () => {
    const arrays = buildRingArrays(512, 512, () => 20, [], [{ x: 60, z: 130 }]);
    expect(arrays.aboveRim.length).toBe(arrays.positions.length / 3);
    const forest = buildRingForest(arrays);
    expect(forest).not.toBeNull();
    expect(forest!.positions.length).toBe(forest!.normals.length);
    // Calm segments near the town exist.
    expect(Math.max(...arrays.calm)).toBeGreaterThan(0.9);
  });
});

describe('round 2 shoreline and vegetation helpers', () => {
  it('softens the water mask into a smooth waterline depth', () => {
    expect(softShoreDepth(0.5)).toBeCloseTo(0, 6);
    expect(softShoreDepth(0.3)).toBeLessThan(0);
    expect(softShoreDepth(1)).toBeCloseTo(1, 6);
    const heights = createTerrainHeights(hillsScene());
    const soft = softWater(heights.ground);
    const cols = heights.ground.cols;
    // Middle of the 3-cell stream (x 31) is water-ish, far land is 0.
    expect(soft[60 * cols + 31]!).toBeGreaterThan(0.6);
    expect(soft[60 * cols + 10]!).toBe(0);
  });

  it('scales trees up with grove variance, leaves other kinds alone', () => {
    const s = treeScale('tree_oak', 300.5, 410.25);
    expect(s).toBeGreaterThanOrEqual(1.15);
    expect(s).toBeLessThanOrEqual(1.75);
    expect(treeScale('bush', 300.5, 410.25)).toBe(1);
  });

  it('gives crowns soft normals from their centre', () => {
    const blob = new IcosahedronGeometry(1, 0);
    softNormals(blob);
    const n = blob.getAttribute('normal');
    const p = blob.getAttribute('position');
    // Every normal points away from the centre.
    for (let i = 0; i < n.count; i++) {
      const dot = n.getX(i) * p.getX(i) + n.getY(i) * p.getY(i) + n.getZ(i) * p.getZ(i);
      expect(dot).toBeGreaterThan(0);
    }
    blob.dispose();
  });
});

describe('round 2 aerial perspective', () => {
  it('keeps a floor of fog on far summits', () => {
    const base = { density: 0.0019, falloffM: 50, baseY: 0, hazeFloor: 0.11, camY: 20 };
    const crisp = heightFogAmount({ ...base, dist: 1000, dy: 300 });
    const hazed = heightFogAmount({ ...base, dist: 1000, dy: 300, aerialFloor: 0.42 });
    expect(hazed).toBeGreaterThanOrEqual(0.42 - 1e-6);
    expect(hazed).toBeGreaterThanOrEqual(crisp);
    // Near points keep their crispness.
    expect(heightFogAmount({ ...base, dist: 100, dy: 0, aerialFloor: 0.42 })).toBe(
      heightFogAmount({ ...base, dist: 100, dy: 0 }),
    );
  });
});
