import type { MapProp, PropStyle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { ShaderMaterial } from 'three';
import {
  boatMirrorGeometry,
  createBoatMirrors,
  MIRROR_LIFT_M,
  planBoatMirrors,
  SHALLOW_M,
} from './boat-mirrors';
import { planTownSectors } from './town-plan';

const boat = (x: number, style?: PropStyle): MapProp => ({
  model: 'boat',
  x,
  z: 20,
  rot: 0.4,
  scale: 1,
  width: 2,
  depth: 6,
  height: style === 'boat_sail' ? 12 : 1.4,
  ...(style ? { style } : {}),
});
const water = (x: number) => (x < 100 ? 0.2 : Number.NEGATIVE_INFINITY);
const uniforms = {} as Parameters<typeof createBoatMirrors>[1];
const plan = (props: MapProp[]) => planBoatMirrors(planTownSectors(props), water);

describe('boats on the water (M6.3)', () => {
  it('takes the boats that float, not those ashore and not the buoys', () => {
    const boats = plan([
      boat(10),
      boat(20, 'boat_sail'),
      boat(30, 'boat_upturned'),
      boat(40, 'boat_buoys'),
      boat(150),
    ]);
    expect(boats.map(({ x }) => x)).toEqual([10, 20]);
    expect(boats[0]).toMatchObject({ level: 0.2, mast: 0 });
    expect(boats[1]?.mast).toBe(12);
  });

  it('lies flat on the water, soft at the rim, and knows the height of every point', () => {
    const boats = plan([boat(10), boat(20, 'boat_sail')]);
    const geometry = boatMirrorGeometry(boats)!;
    const position = geometry.getAttribute('position');
    const mirror = geometry.getAttribute('mirror');
    for (let i = 0; i < position.count; i++) {
      expect(position.getY(i)).toBeCloseTo(0.2);
      expect(mirror.getZ(i)).toBeGreaterThan(0);
      // Only full or empty directions: the shader tells hull points by them.
      const out = Math.hypot(mirror.getX(i), mirror.getY(i));
      expect(Math.min(Math.abs(out), Math.abs(out - 1))).toBeLessThan(1e-5);
      // The outermost points are the ones without any cover.
      const far = Math.hypot(position.getX(i) - boats[0]!.x, position.getZ(i) - boats[0]!.z);
      if (i < 37 && far > boats[0]!.length / 2 + 0.3) expect(mirror.getW(i)).toBe(0);
    }
    // Few enough to be free on every quality.
    expect(geometry.getIndex()!.count / 3 / boats.length).toBeLessThan(70);
  });

  it('lies at the height of its mesh in the world, which the tide moves, and nowhere at that of a vertex', () => {
    const mirrors = createBoatMirrors(plan([boat(10)]), uniforms)!;
    const { vertexShader } = mirrors.mesh.material as ShaderMaterial;
    expect(vertexShader).toContain('float level = ( modelMatrix * vec4( position, 1.0 ) ).y;');
    expect(vertexShader).toContain('cameraPosition.y - level');
    expect(vertexShader).toContain(`vec4( p.x, level + ${MIRROR_LIFT_M}, p.y, 1.0 )`);
    expect(vertexShader).not.toContain('position.y +');
    expect(vertexShader.replace('cameraPosition.y', '')).not.toMatch(/position\.y/);
    // The harbour bakes its water: its mesh stays where it is made.
    expect(mirrors.mesh.position.toArray()).toEqual([0, 0, 0]);
    mirrors.dispose();
  });

  it('fades in with the water a boat of the tide stands in, and is whole in a harbour', () => {
    const beds = (bedAt?: (x: number) => number) => {
      const boats = planBoatMirrors(planTownSectors([boat(10)]), water, bedAt);
      return [...new Set(boatMirrorGeometry(boats)!.getAttribute('bed').array)];
    };
    expect(beds(() => -0.75)).toEqual([-0.75]);
    expect(0.2 - beds()[0]!).toBeGreaterThan(SHALLOW_M.whole);
    const mirrors = createBoatMirrors(plan([boat(10)]), uniforms)!;
    expect((mirrors.mesh.material as ShaderMaterial).vertexShader).toContain(
      'vAlpha *= smoothstep( 0.15, 0.30, level - bed );',
    );
    mirrors.dispose();
  });

  it('is nothing without a boat', () => {
    expect(createBoatMirrors([], uniforms)).toBeNull();
  });
});
