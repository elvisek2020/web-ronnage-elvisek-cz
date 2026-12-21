import type { MapProp } from '@ronnage/content-schema';
import { BoxGeometry, Box3, Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  BUCKET_HEIGHT_M,
  CHIMNEY_HEIGHT_M,
  CRATE_HEIGHT_M,
  DOOR_HALF_WIDTH_M,
  HOUSE_DECOR_SLOTS,
  STALL_DECOR_SLOTS,
  TREE_LOD_HYSTERESIS_M,
  alignLongAxis,
  alignedFitMatrix,
  fitMatrix,
  fitScale,
  gatePieces,
  houseDecor,
  houseShape,
  planarUvs,
  propShade,
  stallDecor,
  treeLodFar,
  variantIndex,
  wallSegments,
  wellDecor,
} from './prop-placement';

const house: MapProp = {
  model: 'house',
  x: 10,
  z: 10,
  rot: 0,
  scale: 1,
  width: 10,
  depth: 8,
  height: 5.5,
};

describe('variants and shades', () => {
  it('picks a deterministic variant in range, spread over all variants', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 300; i++) {
      const variant = variantIndex(i, 3);
      expect(variant).toBeGreaterThanOrEqual(0);
      expect(variant).toBeLessThan(3);
      expect(variantIndex(i, 3)).toBe(variant);
      seen.add(variant);
    }
    expect(seen.size).toBe(3);
    expect(variantIndex(5, 1)).toBe(0);
    expect(variantIndex(5, 0)).toBe(0);
  });

  it('keeps the brightness jitter inside ± amount', () => {
    for (let i = 0; i < 100; i++) {
      expect(Math.abs(propShade(i, 0.08) - 1)).toBeLessThanOrEqual(0.08);
    }
  });
});

describe('fit', () => {
  const model = { width: 2, height: 4, depth: 1 };
  const target = { width: 3, height: 6, depth: 3 };

  it('scales uniformly to the height, uniformly into the footprint or per axis', () => {
    expect(fitScale('height', model, target).toArray()).toEqual([1.5, 1.5, 1.5]);
    expect(fitScale('footprint', model, target).toArray()).toEqual([1.5, 1.5, 1.5]);
    expect(fitScale('footprint', model, { ...target, depth: 1 }).toArray()).toEqual([1, 1, 1]);
    expect(fitScale('stretch', model, target).toArray()).toEqual([1.5, 1.5, 3]);
    // Degenerate sizes never produce NaN or infinite scales.
    const flat = fitScale('stretch', { width: 0, height: 1, depth: 1 }, target);
    expect(flat.toArray().every(Number.isFinite)).toBe(true);
  });

  it('moves the base centre to the origin and reports the fitted size', () => {
    const bounds = new Box3(new Vector3(1, 2, -1), new Vector3(3, 6, 0));
    const { matrix, size } = fitMatrix(bounds, 'height', target);
    const base = new Vector3(2, 2, -0.5).applyMatrix4(matrix);
    expect(base.toArray().map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0, 0, 0]);
    const top = new Vector3(2, 6, -0.5).applyMatrix4(matrix);
    expect(top.y).toBeCloseTo(6);
    expect(size).toEqual({ width: 3, height: 6, depth: 1.5 });
  });
});

describe('wallSegments', () => {
  it('splits a wall into equal pieces close to the segment length', () => {
    expect(wallSegments(12, 2)).toEqual({ size: 2, centers: [-5, -3, -1, 1, 3, 5] });
    const odd = wallSegments(7, 2);
    expect(odd.centers).toHaveLength(4);
    expect(odd.size).toBeCloseTo(1.75);
    expect(wallSegments(0.5, 2).centers).toEqual([0]);
  });
});

describe('houseDecor', () => {
  it('puts the door on the front, windows on the walls and a chimney on the roof', () => {
    const spots = houseDecor(house, 3);
    const shape = houseShape(house);
    const doors = spots.filter((spot) => spot.slot === 'door');
    expect(doors).toMatchObject([{ slot: 'door', x: 0, y: 0, z: 4, yaw: 0 }]);
    expect(doors[0]!.height).toBeLessThanOrEqual(2.1);
    expect(doors[0]!.height).toBeLessThan(shape.walls);
    const windows = spots.filter((spot) => spot.slot === 'window');
    // Wide house: 2 front, 2 back, 2 per side.
    expect(windows).toHaveLength(8);
    for (const window of windows) {
      const onFrontOrBack = Math.abs(Math.abs(window.z) - 4) < 1e-9 && Math.abs(window.x) < 5;
      const onSide = Math.abs(Math.abs(window.x) - 5) < 1e-9 && Math.abs(window.z) < 4;
      expect(onFrontOrBack || onSide).toBe(true);
      expect(window.y).toBeGreaterThan(0.4);
      expect(window.y + window.height).toBeLessThan(shape.walls);
      // Facing outwards: (sin yaw, cos yaw) points away from the house centre.
      const out = window.x * Math.sin(window.yaw) + window.z * Math.cos(window.yaw);
      expect(out).toBeGreaterThan(0);
    }
    const chimneys = spots.filter((spot) => spot.slot === 'chimney');
    expect(chimneys).toHaveLength(1);
    const chimney = chimneys[0]!;
    expect(chimney.height).toBe(CHIMNEY_HEIGHT_M);
    expect(chimney.y).toBeGreaterThan(shape.walls);
    expect(chimney.y).toBeLessThan(shape.walls + shape.roofHeight);
    expect(Math.abs(chimney.x)).toBeLessThan(shape.length / 2);
    expect(houseDecor(house, 3)).toEqual(spots);
  });

  it('hangs one lantern beside the door, under the eaves (M4.3.1)', () => {
    expect(HOUSE_DECOR_SLOTS.indexOf('lantern')).toBe(3);
    const shape = houseShape(house);
    const sides = new Set<number>();
    for (let i = 0; i < 20; i++) {
      const lanterns = houseDecor(house, i).filter((spot) => spot.slot === 'lantern');
      expect(lanterns).toHaveLength(1);
      const lantern = lanterns[0]!;
      expect(lantern.z).toBe(4);
      expect(lantern.yaw).toBe(0);
      expect(Math.abs(lantern.x)).toBeGreaterThan(DOOR_HALF_WIDTH_M);
      expect(Math.abs(lantern.x)).toBeLessThan(5 * 0.32);
      const centre = lantern.y + lantern.height / 2;
      expect(centre).toBeGreaterThan(1.8);
      expect(centre).toBeLessThan(2.5);
      expect(lantern.y + lantern.height).toBeLessThan(shape.walls);
      sides.add(Math.sign(lantern.x));
    }
    expect(sides).toEqual(new Set([-1, 1]));
  });

  it('gives a small house fewer windows', () => {
    const small = houseDecor({ ...house, width: 5, depth: 5 }, 1);
    expect(small.filter((spot) => spot.slot === 'window')).toHaveLength(3);
  });
});

describe('stallDecor', () => {
  it('places a barrel and a crate beside the stall, sometimes a second barrel', () => {
    const stall: MapProp = { model: 'stall', x: 0, z: 0, rot: 0, scale: 1, width: 3, depth: 2 };
    let extra = 0;
    for (let i = 0; i < 40; i++) {
      const spots = stallDecor(stall, i);
      expect(spots.filter((spot) => spot.slot === 'crate')).toHaveLength(1);
      const barrels = spots.filter((spot) => spot.slot === 'barrel');
      expect(barrels.length).toBeGreaterThanOrEqual(1);
      if (barrels.length > 1) extra++;
      for (const spot of spots) expect(Math.abs(spot.x)).toBeGreaterThan(1.5);
    }
    expect(extra).toBeGreaterThan(0);
    expect(extra).toBeLessThan(40);
  });

  it('adds a barrel of apples and a crate of produce on top of the crate (M4.3.1)', () => {
    expect(STALL_DECOR_SLOTS.slice(2)).toEqual(['barrel_produce', 'crate_produce']);
    const stall: MapProp = { model: 'stall', x: 0, z: 0, rot: 0, scale: 1, width: 3, depth: 2 };
    for (let i = 0; i < 40; i++) {
      const spots = stallDecor(stall, i);
      const crate = spots.find((spot) => spot.slot === 'crate')!;
      const produce = spots.filter((spot) => spot.slot === 'crate_produce');
      expect(produce).toHaveLength(1);
      expect(produce[0]).toMatchObject({ x: crate.x, z: crate.z, y: CRATE_HEIGHT_M });
      const apples = spots.filter((spot) => spot.slot === 'barrel_produce');
      expect(apples).toHaveLength(1);
      expect(apples[0]!.y).toBe(0);
      // Never on top of another ground spot.
      for (const spot of spots) {
        if (spot === apples[0] || spot.y > 0) continue;
        expect(Math.hypot(spot.x - apples[0]!.x, spot.z - apples[0]!.z)).toBeGreaterThan(0.5);
      }
      expect(stallDecor(stall, i)).toEqual(spots);
    }
  });
});

describe('wellDecor', () => {
  it('puts the bucket beside the ring on a deterministic side', () => {
    const angles = new Set<number>();
    for (let i = 0; i < 10; i++) {
      const spot = wellDecor(i, 2.4, 2.4);
      expect(spot.height).toBe(BUCKET_HEIGHT_M);
      const radius = Math.hypot(spot.x, spot.z);
      expect(radius).toBeGreaterThan(0.8);
      expect(radius).toBeLessThan(1.4);
      expect(wellDecor(i, 2.4, 2.4)).toEqual(spot);
      angles.add(Math.round(Math.atan2(spot.z, spot.x) * 10));
    }
    expect(angles.size).toBeGreaterThan(5);
  });
});

describe('treeLodFar', () => {
  it('switches far beyond the distance + hysteresis and back below the distance', () => {
    expect(treeLodFar(false, 61, 60)).toBe(false);
    expect(treeLodFar(false, 60 + TREE_LOD_HYSTERESIS_M + 0.1, 60)).toBe(true);
    expect(treeLodFar(true, 61, 60)).toBe(true);
    expect(treeLodFar(true, 59.9, 60)).toBe(false);
    expect(treeLodFar(true, 500, 0)).toBe(false);
    expect(treeLodFar(false, 500, 0)).toBe(false);
  });
});

describe('planarUvs', () => {
  it('maps walls upright in metres and roof slopes along the slope', () => {
    const geometry = planarUvs(new BoxGeometry(4, 2, 2).toNonIndexed(), 2);
    const uv = geometry.getAttribute('uv');
    const position = geometry.getAttribute('position');
    // Front face (+z, normal (0, 0, 1)) is vertices 24..29 of a non-indexed box.
    for (let i = 24; i < 30; i++) {
      expect(uv.getX(i)).toBeCloseTo(position.getX(i) / 2);
      expect(uv.getY(i)).toBeCloseTo(position.getY(i) / 2);
    }
    let span = 0;
    for (let i = 24; i < 30; i++) span = Math.max(span, Math.abs(uv.getX(i)));
    expect(span).toBeCloseTo(1);
  });
});

describe('alignLongAxis', () => {
  it('turns a model modelled along z when the prop runs along x, and back', () => {
    const alongZ = new Box3(new Vector3(-0.13, 0, -0.5), new Vector3(0.5, 1.31, 0.5));
    const wall = { width: 10, height: 5, depth: 1.2 };
    const fitted = alignedFitMatrix(alongZ, 'stretch', wall);
    const turned = alongZ.clone().applyMatrix4(fitted.matrix);
    expect(turned.max.x - turned.min.x).toBeCloseTo(10);
    expect(turned.max.z - turned.min.z).toBeCloseTo(1.2);
    expect(turned.min.y).toBeCloseTo(0);
    // Square or already aligned: no turn.
    const square = new Box3(new Vector3(-0.5, 0, -0.5), new Vector3(0.5, 1, 0.5));
    expect(alignLongAxis(square, wall).equals(new Matrix4())).toBe(true);
    const alongX = new Box3(new Vector3(-1, 0, -0.2), new Vector3(1, 1, 0.2));
    expect(alignLongAxis(alongX, wall).equals(new Matrix4())).toBe(true);
    expect(alignLongAxis(alongX, { width: 1, height: 1, depth: 5 }).equals(new Matrix4())).toBe(
      false,
    );
  });
});

describe('gatePieces', () => {
  it('keeps the opening walkable between two towers under a lintel', () => {
    const gate: MapProp = {
      model: 'gate',
      x: 0,
      z: 0,
      rot: 0,
      scale: 1,
      width: 8,
      depth: 1.2,
      height: 5,
    };
    const [left, right, lintel] = gatePieces(gate);
    expect(left!.x + left!.width / 2).toBeCloseTo(-4);
    expect(right!.x - right!.width / 2).toBeCloseTo(4);
    expect(left!.height).toBe(5);
    expect(lintel!.y).toBeGreaterThan(3);
    expect(lintel!.y + lintel!.height).toBeCloseTo(5);
    expect(lintel!.width).toBeGreaterThan(8);
  });
});
