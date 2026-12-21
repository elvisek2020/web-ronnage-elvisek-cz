import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  NeutralToneMapping,
  NoToneMapping,
  SRGBColorSpace,
  Vector3,
  type WebGLRenderer,
} from 'three';
import { describe, expect, it } from 'vitest';
import {
  HARD_SHADOW_RADIUS,
  applyColorPipeline,
  shadowRadiusOf,
  snapShadowCenter,
  sunDirection,
  toneMappingOf,
} from './lighting';
import { fakeEnvironment } from './world/fake-environment';

const lighting = fakeEnvironment().lighting;
const withSun = (elevation: number, azimuth: number) => ({
  ...lighting,
  sun: { ...lighting.sun, elevation_deg: elevation, azimuth_deg: azimuth },
});

describe('toneMappingOf', () => {
  it('maps every content name to the three.js constant', () => {
    expect(toneMappingOf('aces')).toBe(ACESFilmicToneMapping);
    expect(toneMappingOf('agx')).toBe(AgXToneMapping);
    expect(toneMappingOf('neutral')).toBe(NeutralToneMapping);
    expect(toneMappingOf('none')).toBe(NoToneMapping);
  });
});

describe('applyColorPipeline', () => {
  it('sets sRGB output, tone mapping and exposure (none without an environment)', () => {
    const renderer = {} as WebGLRenderer;
    applyColorPipeline(renderer, fakeEnvironment());
    expect(renderer.outputColorSpace).toBe(SRGBColorSpace);
    expect(renderer.toneMapping).toBe(ACESFilmicToneMapping);
    expect(renderer.toneMappingExposure).toBeCloseTo(1.1);
    applyColorPipeline(renderer, null);
    expect(renderer.toneMapping).toBe(NoToneMapping);
    expect(renderer.toneMappingExposure).toBe(1);
  });
});

describe('sunDirection', () => {
  it('points north (−z) at azimuth 0 and east (+x) at 90, up by the elevation', () => {
    const north = sunDirection(withSun(30, 0));
    expect(north.x).toBeCloseTo(0);
    expect(north.z).toBeLessThan(0);
    expect(north.y).toBeCloseTo(Math.sin(Math.PI / 6));
    const east = sunDirection(withSun(30, 90));
    expect(east.x).toBeGreaterThan(0);
    expect(east.z).toBeCloseTo(0);
    const zenith = sunDirection(withSun(90, 123));
    expect(zenith.y).toBeCloseTo(1);
  });

  it('is a unit vector and shines from the south-west by default (shadows fall north-east)', () => {
    const dir = sunDirection(lighting);
    expect(dir.length()).toBeCloseTo(1);
    expect(dir.x).toBeLessThan(0);
    expect(dir.z).toBeGreaterThan(0);
  });
});

describe('snapShadowCenter', () => {
  const dir = sunDirection(lighting);
  const texel = 80 / 2048;
  // Light-space axes of the shadow camera (same construction as three's lookAt).
  const right = new Vector3().crossVectors(new Vector3(0, 1, 0), dir).normalize();
  const up = new Vector3().crossVectors(dir, right).normalize();

  it('moves the frustum centre only in whole shadow-map texels', () => {
    for (const [x, z] of [
      [10.37, 20.91],
      [64.002, 139.5],
      [-3.3, 7.77],
    ] as const) {
      const snapped = snapShadowCenter(x, z, dir, texel);
      const r = snapped.dot(right) / texel;
      const u = snapped.dot(up) / texel;
      expect(Math.abs(r - Math.round(r))).toBeLessThan(1e-6);
      expect(Math.abs(u - Math.round(u))).toBeLessThan(1e-6);
      // Never far from the requested focus.
      expect(snapped.distanceTo(new Vector3(x, 0, z))).toBeLessThan(texel * 2);
    }
  });

  it('keeps the same centre for focus moves smaller than a texel (no shimmer)', () => {
    const a = snapShadowCenter(50, 50, dir, texel);
    const b = snapShadowCenter(50 + texel * 0.1, 50, dir, texel);
    expect(a.distanceTo(b)).toBeLessThan(texel * 1.01);
    expect(snapShadowCenter(5, 6, dir, 0).toArray()).toEqual([5, 0, 6]);
  });
});

describe('shadowRadiusOf', () => {
  it('uses the YAML radius when soft and a 1-texel radius when hard', () => {
    expect(shadowRadiusOf(lighting, 'soft')).toBe(3);
    expect(shadowRadiusOf(lighting, 'hard')).toBe(HARD_SHADOW_RADIUS);
    const tiny = { ...lighting, shadow: { ...lighting.shadow, radius: 0 } };
    expect(shadowRadiusOf(tiny, 'soft')).toBe(HARD_SHADOW_RADIUS);
  });
});
