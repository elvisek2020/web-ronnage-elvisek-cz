import { Color } from 'three';
import { describe, expect, it } from 'vitest';
import {
  SUN_NOON_ELEVATION_DEG,
  createDayLook,
  elevationDeg,
  horizonFade,
  keyframeSpan,
  moonDirectionAt,
  parseKeyframes,
  sampleDayLook,
  sunDirectionAt,
} from './day-cycle';
import { fakeAtmosphere } from './fake-atmosphere';

describe('day cycle (M6.2 §11.2)', () => {
  it('rises in the east, culminates in the south and sets in the west', () => {
    const sunrise = sunDirectionAt(0.25);
    expect(sunrise.x).toBeCloseTo(1);
    expect(sunrise.y).toBeCloseTo(0);
    const noon = sunDirectionAt(0.5);
    expect(elevationDeg(noon)).toBeCloseTo(SUN_NOON_ELEVATION_DEG);
    expect(noon.z).toBeGreaterThan(0);
    expect(Math.abs(noon.x)).toBeLessThan(1e-9);
    const sunset = sunDirectionAt(0.75);
    expect(sunset.x).toBeCloseTo(-1);
    expect(elevationDeg(sunDirectionAt(0))).toBeLessThan(-50);
  });

  it('puts the moon opposite the sun', () => {
    for (const t of [0, 0.1, 0.3, 0.77]) {
      expect(moonDirectionAt(t).dot(sunDirectionAt(t))).toBeCloseTo(-1);
    }
  });

  it('finds the keyframe span, wrapping past midnight', () => {
    const keys = [{ at: 0.1 }, { at: 0.5 }, { at: 0.8 }];
    const span = keyframeSpan(keys, 0.3);
    expect([span.from, span.to]).toEqual([0, 1]);
    expect(span.weight).toBeCloseTo(0.5);
    const wrap = keyframeSpan(keys, 0.95);
    expect([wrap.from, wrap.to]).toEqual([2, 0]);
    expect(wrap.weight).toBeCloseTo(0.5);
    const early = keyframeSpan(keys, 0.05);
    expect([early.from, early.to]).toEqual([2, 0]);
    expect(early.weight).toBeCloseTo(0.25 / 0.3);
  });

  it('interpolates the keyframes (exact at the keys)', () => {
    const keys = parseKeyframes(fakeAtmosphere().keyframes);
    const look = sampleDayLook(keys, 0.5, createDayLook());
    expect(look.sunIntensity).toBe(3);
    expect(look.fogColor.getHexString()).toBe(new Color('#d0e2ec').getHexString());
    const mid = sampleDayLook(keys, 0.25, createDayLook());
    expect(mid.sunIntensity).toBeCloseTo(1.5);
    expect(mid.stars).toBeCloseTo(0.5);
  });

  it('fades lights by elevation', () => {
    expect(horizonFade(-5, -2, 5)).toBe(0);
    expect(horizonFade(10, -2, 5)).toBe(1);
    expect(horizonFade(1.5, -2, 5)).toBeCloseTo(0.5);
  });
});
