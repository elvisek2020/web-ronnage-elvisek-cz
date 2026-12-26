import { existsSync, readFileSync } from 'node:fs';
import { CRATER, volcanoLook } from '@ronnage/shared';
import type { VolcanoVisuals } from '@ronnage/content-schema';
import { Points, Vector3, type InstancedBufferGeometry, type ShaderMaterial } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { createCraterEmbers } from './crater-embers';
import {
  bakeCraterNet,
  craterNetGlsl,
  TERRAIN_VOLCANO,
  volcanoColorGlsl,
  volcanoGlowGlsl,
} from './crater-net';
import { fakeAtmosphereUniforms } from './fake-uniforms';
import { createVolcano, type Volcano } from './volcano';

const LOOK: VolcanoVisuals = {
  rock: { basalt: '#343136', scoria: '#5a2f28', stream: '#1f1d22' },
  vein: { color: '#ff5512', glow: 2 },
  breath_s: 10,
  smoke: {
    puffs: 24,
    puffs_cheap: 9,
    height_m: 160,
    lean_m: 100,
    rise_s: 60,
    size_m: [20, 70],
    opacity: 0.8,
    color: '#808080',
    lit: '#ff6a26',
    lit_day: 0.1,
    lit_night: 0.8,
  },
  glow: { color: '#ff7a2a', size_m: 60, day: 0.1, night: 0.4 },
  ash: { flakes: 40, radius_m: 160 },
};
let volcano: Volcano | null = null;
afterEach(() => volcano?.dispose());
const build = (uniforms = fakeAtmosphereUniforms()) =>
  (volcano = createVolcano(CRATER.x, 20, CRATER.z, LOOK, uniforms));

describe('smoke over the volcano', () => {
  it('is one draw call that rises from the lava heart, over nobody who fights on the floor', () => {
    const { mesh } = build();
    const { x, y, z } = mesh.position;
    expect(volcanoLook(x, z, { basalt: 0, stream: 0, vein: 9 }).vein).toBe(0);
    expect(Math.hypot(x - CRATER.x, z - CRATER.z)).toBeGreaterThan(CRATER.floorRadius);
    expect(y).toBeGreaterThan(45);
    expect(mesh.children).toHaveLength(0);
    expect((mesh.material as ShaderMaterial).depthWrite).toBe(false);
  });

  it('has fewer clouds on „Nízká“ and with „Šetřit baterii“, and the few still are an even column', () => {
    const smoke = build();
    const { mesh } = smoke;
    const geometry = mesh.geometry as InstancedBufferGeometry;
    // One more: the light over the mouth.
    for (const [quality, clouds] of [
      [{ models: true, cloudShadows: true }, 24],
      [{ models: true, cloudShadows: false }, 9],
      [{ models: false, cloudShadows: false }, 9],
    ] as const) {
      smoke.setQuality(quality);
      expect(geometry.instanceCount).toBe(clouds + 1);
    }
    const puffs = geometry.getAttribute('aPuff');
    const turns = Array.from({ length: 9 }, (_, i) => puffs.getX(i + 1)).sort((a, b) => a - b);
    const gaps = turns.map((turn, i) => (turns[i + 1] ?? (turns[0] as number) + 1) - turn);
    expect(Math.max(...gaps)).toBeLessThan(0.2);
  });

  it('leans with the wind and follows when it turns, never at once', () => {
    const uniforms = fakeAtmosphereUniforms({ time: 1 });
    uniforms.uWind.value.set(1, 0.5, 0);
    const smoke = build(uniforms);
    const { mesh } = smoke;
    const lean = (mesh.material as ShaderMaterial).uniforms.uLean!.value as {
      x: number;
      y: number;
    };
    smoke.update();
    const strong = lean.x;
    expect(strong).toBeGreaterThan(50);
    uniforms.uWind.value.set(0, 0.5, 1);
    uniforms.uTime.value += 0.1;
    smoke.update();
    expect(lean.x).toBeGreaterThan(strong * 0.9);
    uniforms.uTime.value += 60;
    smoke.update();
    expect(lean.x).toBeCloseTo(0, 3);
    expect(lean.y).toBeCloseTo(strong, 3);
  });

  it('breathes slowly together with the veins, and leaves the rock as it was when it goes', () => {
    const { mesh } = build();
    const beat = (mesh.material as ShaderMaterial).uniforms.uBreath!.value as number;
    expect((2 * Math.PI) / beat).toBeCloseTo(10);
    expect(TERRAIN_VOLCANO.uVolcanoBreath.value.toArray()).toEqual([beat, 1, 20]);
    volcano?.dispose();
    volcano = null;
    expect(TERRAIN_VOLCANO.uVolcanoBreath.value.y).toBe(0);
    expect(TERRAIN_VOLCANO.uVolcanoVein.value.r).toBe(0);
  });
});

describe('sparks and falling ash', () => {
  it('are one draw call, only near the volcano', () => {
    const uniforms = fakeAtmosphereUniforms();
    const embers = createCraterEmbers(900, 900, 34, () => 20, { uniforms, ash: LOOK.ash });
    expect(embers.points).toBeInstanceOf(Points);
    expect(embers.points.geometry.getAttribute('position').count).toBe(130 + LOOK.ash.flakes);
    embers.update(1, new Vector3(900 + LOOK.ash.radius_m - 1, 30, 900));
    expect(embers.points.visible).toBe(true);
    embers.update(1, new Vector3(900 + LOOK.ash.radius_m + 1, 30, 900));
    expect(embers.points.visible).toBe(false);
    embers.dispose();
  });
});

describe('the face of the volcano', () => {
  it('costs the terrain one texture it had already, about half a megabyte', () => {
    const net = bakeCraterNet();
    const { data, width } = net.image as { data: Uint8Array; width: number };
    expect(data.length).toBeLessThan(640 * 1024);
    // The heart glows (blue = distance from fire), the floor beside it does not.
    const { mesh } = build();
    const texel = (x: number, z: number, channel: number) => {
      const span = 208;
      const col = Math.floor(((x - CRATER.x) / span + 0.5) * width);
      const row = Math.floor(((z - CRATER.z) / span + 0.5) * width);
      return data[(row * width + col) * 4 + channel] as number;
    };
    expect(texel(mesh.position.x, mesh.position.z, 2)).toBe(0);
    expect(texel(CRATER.x, CRATER.z, 2)).toBe(255);
    net.dispose();
  });

  it('the pool glows where it is level, the wall over it only in the tongue of old lava', () => {
    const glsl = volcanoGlowGlsl('g', 'p', 'n');
    expect(glsl).toContain('* ( 1.0 - veinWall )');
    expect(glsl).toContain('float fallUp');
    // Off without the volcano, and numbers, no words.
    expect(glsl.match(/cone\.w > 0\.0/g)).toHaveLength(2);
    expect(glsl).not.toMatch(/NaN|undefined|Infinity/);
  });

  it('is off without the volcano: every colour stays', () => {
    expect(craterNetGlsl('p')).toContain('coneWay * uVolcanoBreath.y');
    expect(volcanoColorGlsl('c', 'p', 'n', 0.2)).toMatch(/^if \( cone\.w > 0\.0/);
  });
});

const BUNDLE_URL = new URL('../../../../../content/dist/content.bundle.json', import.meta.url);

describe.skipIf(!existsSync(BUNDLE_URL))('content', () => {
  it('dozes and does not erupt: a slow breath, a slow column', () => {
    const bundle = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as {
      visuals: { world: { volcano?: VolcanoVisuals } };
    };
    const look = bundle.visuals.world.volcano;
    if (!look) throw new Error('no volcano');
    expect(look.breath_s).toBeGreaterThanOrEqual(8);
    expect(look.smoke.height_m / look.smoke.rise_s).toBeLessThan(4);
    expect(look.smoke.puffs_cheap).toBeLessThan(look.smoke.puffs);
  });
});
