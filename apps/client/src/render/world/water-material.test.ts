import { describe, expect, it } from 'vitest';
import { crossingScene } from '../scene-fixture';
import {
  WATER_BED_Y,
  WATER_SURFACE_Y,
  decodeGround,
  terrainHeights,
  waterSurfaceMask,
} from '../terrain';
import { fakeEnvironment, fakeField } from './fake-environment';
import {
  FORD_RIPPLE_FACTOR,
  WATER_DEPTH_ATTRIBUTE,
  WATER_SHORE_DEPTH,
  createWaterMaterial,
  waterDepthField,
  waterDetailGeometry,
  waterLook,
} from './water-material';
import { Color } from 'three';

/** 12 × 6 m: a 6 m wide stream (cols 3–8) between grass banks. */
const stream = () => fakeField(12, 6, (col) => (col >= 3 && col <= 8 ? 'water' : 'grass'));
const depthsOf = (field: ReturnType<typeof stream>) => {
  const heights = terrainHeights({ ...field });
  return { heights, depths: waterDepthField(field, heights, WATER_SURFACE_Y, WATER_BED_Y) };
};
const at = (field: { cols: number }, depths: Float32Array, ix: number, iz: number) =>
  depths[iz * (field.cols + 1) + ix] as number;

describe('waterDepthField', () => {
  it('starts at the shore depth on the bank vertices and grows towards the middle', () => {
    const field = stream();
    const { depths } = depthsOf(field);
    expect(depths).toHaveLength((field.cols + 1) * (field.rows + 1));
    // Vertex column 3 touches grass (col 2) and water (col 3): shore bed vertex.
    expect(at(field, depths, 3, 2)).toBeCloseTo(WATER_SHORE_DEPTH);
    expect(at(field, depths, 4, 2)).toBeGreaterThan(at(field, depths, 3, 2));
    expect(at(field, depths, 5, 2)).toBeGreaterThan(at(field, depths, 4, 2));
    // Symmetric stream.
    expect(at(field, depths, 4, 2)).toBeCloseTo(at(field, depths, 8, 2));
    for (const value of depths) expect(value).toBeLessThanOrEqual(1);
  });

  it('is negative on land, so it crosses 0 at the waterline between bed and bank', () => {
    const field = stream();
    const { heights, depths } = depthsOf(field);
    const land = at(field, depths, 2, 2);
    expect(land).toBeLessThan(0);
    // Linear depth between the bank vertex (ix 2) and the bed vertex (ix 3) is 0 where the
    // linear terrain height crosses the water surface.
    const bank = heights[2 * (field.cols + 1) + 2] as number;
    const bed = heights[2 * (field.cols + 1) + 3] as number;
    const tHeight = (bank - WATER_SURFACE_Y) / (bank - bed);
    const tDepth = land / (land - at(field, depths, 3, 2));
    expect(tDepth).toBeCloseTo(tHeight, 5);
  });

  it('treats the map edge as more water (the stream leaves the map without a shore)', () => {
    const field = stream();
    const { depths } = depthsOf(field);
    expect(at(field, depths, 6, 0)).toBeCloseTo(at(field, depths, 6, 3));
    const allWater = fakeField(3, 3, () => 'water');
    const deep = waterDepthField(allWater, terrainHeights(allWater), WATER_SURFACE_Y, WATER_BED_Y);
    expect(Array.from(deep).every((value) => value === 1)).toBe(true);
  });
});

describe('waterDetailGeometry', () => {
  it('has one quad per masked cell over shared corner vertices with the depth attribute', () => {
    const field = decodeGround(crossingScene());
    const mask = waterSurfaceMask(field);
    const heights = terrainHeights(field);
    const depths = waterDepthField(field, heights, WATER_SURFACE_Y, WATER_BED_Y);
    const geometry = waterDetailGeometry(field, mask, WATER_SURFACE_Y, depths)!;
    const cells = mask.reduce((sum, value) => sum + value, 0);
    expect(geometry.getIndex()!.count).toBe(cells * 6);
    const position = geometry.getAttribute('position');
    expect(position.count).toBeLessThan(cells * 4);
    const depth = geometry.getAttribute(WATER_DEPTH_ATTRIBUTE);
    expect(depth.count).toBe(position.count);
    for (let i = 0; i < position.count; i++) {
      expect(position.getY(i)).toBeCloseTo(WATER_SURFACE_Y);
      const ix = Math.round(position.getX(i));
      const iz = Math.round(position.getZ(i));
      expect(depth.getX(i)).toBeCloseTo(depths[iz * (field.cols + 1) + ix] as number);
    }
    // Normals face up.
    expect(geometry.getAttribute('normal').getY(0)).toBeCloseTo(1);
    expect(waterDetailGeometry(field, new Uint8Array(mask.length), 0, depths)).toBeNull();
  });
});

describe('water look and material', () => {
  const detail = fakeEnvironment().water_detail;

  it('gives the ford its own calm, see-through look without foam', () => {
    const streamLook = waterLook(detail, false);
    const ford = waterLook(detail, true);
    expect(streamLook.shallowOpacity).toBeLessThan(streamLook.deepOpacity);
    expect(streamLook.foamWidth).toBeGreaterThan(0);
    expect(ford.foamWidth).toBe(0);
    expect(ford.shallowOpacity).toBe(detail.ford_opacity);
    expect(ford.deepOpacity).toBe(detail.ford_opacity);
    expect(ford.rippleStrength).toBeCloseTo(detail.ripple_strength * FORD_RIPPLE_FACTOR);
    expect(ford.shallow.getHexString()).toBe(new Color(detail.ford_color).getHexString());
  });

  it('patches the Lambert shader with depth tint, ripples, foam and sparkle', () => {
    const water = createWaterMaterial(detail, { flowMps: 0.1, ford: false, sheen: new Color() });
    const shader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: '#include <common>\nvoid main() {\n#include <begin_vertex>\n}',
      fragmentShader: [
        '#include <common>',
        'void main() {',
        '#include <color_fragment>',
        '#include <normal_fragment_maps>',
        '#include <lights_fragment_end>',
        '}',
      ].join('\n'),
    };
    water.material.onBeforeCompile(shader as never, undefined as never);
    expect(shader.vertexShader).toContain(`attribute float ${WATER_DEPTH_ATTRIBUTE};`);
    expect(shader.fragmentShader).toContain('uWaterFoamWidth');
    expect(shader.fragmentShader).toContain('directionalLights[0]');
    expect(shader.fragmentShader).toContain('normal = normalize((viewMatrix');
    expect(water.material.transparent).toBe(true);
    expect(water.material.depthWrite).toBe(false);
    water.setTime(12.5);
    expect(shader.uniforms.uWaterTime?.value).toBe(12.5);
    expect(water.material.customProgramCacheKey()).toBe('water-detail');
    water.dispose();

    const ford = createWaterMaterial(detail, { flowMps: 0.1, ford: true, sheen: new Color() });
    const fordShader = { ...shader, uniforms: {} as Record<string, { value: unknown }> };
    fordShader.vertexShader = '#include <common>\nvoid main() {\n#include <begin_vertex>\n}';
    ford.material.onBeforeCompile(fordShader as never, undefined as never);
    expect(fordShader.vertexShader).not.toContain(`attribute float ${WATER_DEPTH_ATTRIBUTE};`);
    expect(ford.material.customProgramCacheKey()).toBe('water-detail:ford');
    ford.dispose();
  });
});
