import { describe, expect, it } from 'vitest';
import { tinyScene } from '../../render/scene-fixture';
import { DOT_COLORS, FLAT_GROUND_COLOR, GROUND_COLORS, STRUCTURE_COLORS } from './palette';
import { minimapRasterSpec, RASTER_PX_PER_M, type RasterOp } from './raster-spec';

const ofKind = <K extends RasterOp['kind']>(ops: RasterOp[], kind: K) =>
  ops.filter((op): op is Extract<RasterOp, { kind: K }> => op.kind === kind);

describe('minimapRasterSpec', () => {
  it('sizes the raster at 2 px per metre', () => {
    const spec = minimapRasterSpec(tinyScene(), { width: 0, depth: 0 });
    expect(RASTER_PX_PER_M).toBe(2);
    expect(spec).toMatchObject({ widthPx: 8, heightPx: 6, pxPerM: 2 });
    expect(spec.background).toBe(FLAT_GROUND_COLOR);
  });

  it('merges ground cells of one colour per row and leaves grass to the background', () => {
    const rects = ofKind(minimapRasterSpec(tinyScene(), { width: 0, depth: 0 }).ops, 'rect');
    // Row 0: grass grass water dirt → water (x 4) and dirt (x 6); grass is the background.
    expect(rects.filter((r) => r.y === 0)).toEqual([
      { kind: 'rect', x: 4, y: 0, w: 2, h: 2, color: GROUND_COLORS.water },
      { kind: 'rect', x: 6, y: 0, w: 2, h: 2, color: GROUND_COLORS.dirt },
    ]);
    // The water column spans all three rows.
    expect(rects.filter((r) => r.color === GROUND_COLORS.water)).toHaveLength(3);
    expect(rects.some((r) => r.color === GROUND_COLORS.grass)).toBe(false);
  });

  it('draws trees and large rocks as dots, skips bushes, small rocks and signposts', () => {
    const scene = tinyScene();
    const dots = ofKind(minimapRasterSpec(scene, { width: 0, depth: 0 }).ops, 'dot');
    const expected = scene.props.filter((p) => DOT_COLORS[p.model] !== undefined).length;
    expect(dots).toHaveLength(expected);
    expect(dots[0]).toMatchObject({ cx: 1, cy: 1, color: DOT_COLORS.tree_pine });
    expect(dots.every((dot) => dot.r >= 1)).toBe(true);
  });

  it('draws structures as rotated boxes after the dots, the bridge first', () => {
    const ops = minimapRasterSpec(tinyScene(), { width: 0, depth: 0 }).ops;
    const boxes = ofKind(ops, 'box');
    expect(boxes[0]?.color).toBe(STRUCTURE_COLORS.bridge);
    const house = boxes.find((box) => box.color === STRUCTURE_COLORS.house);
    // house: width 2, depth 3 at (1, 1), rot π/2 → canvas angle −π/2.
    expect(house).toMatchObject({ cx: 2, cy: 2, w: 4, h: 6 });
    expect(house?.angle).toBeCloseTo(-Math.PI / 2, 9);
    // The ruin tower has no size: default 6 m × scale 0.5.
    const ruin = boxes.find((box) => box.color === STRUCTURE_COLORS.ruin_tower);
    expect(ruin).toMatchObject({ w: 6, h: 6 });
    // Thin fences stay visible.
    const fence = boxes.find((box) => box.color === STRUCTURE_COLORS.fence);
    expect(fence?.h).toBeGreaterThanOrEqual(1.5);
    const lastDot = ops.findLastIndex((op) => op.kind === 'dot');
    const firstBox = ops.findIndex((op) => op.kind === 'box');
    expect(firstBox).toBeGreaterThan(lastDot);
  });

  it('is a flat placeholder of the zone size without a scene', () => {
    const spec = minimapRasterSpec(null, { width: 100, depth: 50 });
    expect(spec).toEqual({
      widthPx: 200,
      heightPx: 100,
      pxPerM: 2,
      background: FLAT_GROUND_COLOR,
      ops: [],
    });
  });

  it('survives a broken ground grid (props only)', () => {
    const scene = tinyScene();
    scene.ground = { ...scene.ground, runs: [1, 0] };
    const spec = minimapRasterSpec(scene, { width: 0, depth: 0 });
    expect(ofKind(spec.ops, 'rect')).toHaveLength(0);
    expect(ofKind(spec.ops, 'box').length).toBeGreaterThan(0);
  });
});
