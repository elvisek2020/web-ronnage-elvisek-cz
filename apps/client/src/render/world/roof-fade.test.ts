import type { MapProp } from '@ronnage/content-schema';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  ROOF_FADE_OPACITY,
  ROOF_FADE_S,
  roofBoxOf,
  roofsToFade,
  segmentHitsRoof,
  stepOpacity,
} from './roof-fade';

const house: MapProp = {
  model: 'house',
  x: 0,
  z: 0,
  rot: 0,
  scale: 1,
  width: 10,
  depth: 8,
  height: 5,
};

describe('roofBoxOf', () => {
  it('covers the upper walls and the roof with the overhang', () => {
    const box = roofBoxOf(house, 2);
    expect(box.halfX).toBeCloseTo(5.4);
    expect(box.halfZ).toBeCloseTo(4.4);
    expect(box.yMax).toBeCloseTo(2 + 5);
    expect(box.yMin).toBeGreaterThan(2);
    expect(box.yMin).toBeLessThan(2 + 5 * 0.55);
  });
});

describe('roofsToFade', () => {
  const boxes = [roofBoxOf(house, 0), roofBoxOf({ ...house, x: 40 }, 0)];
  // Camera south (+z) and above, looking north like the default rig.
  const camera = new Vector3(0, 14, 22);

  it('fades the roof between the camera and a character behind the house', () => {
    const out = roofsToFade(boxes, camera, new Vector3(0, 0, -6), new Uint8Array(2));
    expect([...out]).toEqual([1, 0]);
  });

  it('keeps roofs when the character stands in front of them', () => {
    const out = roofsToFade(boxes, camera, new Vector3(0, 0, 8), new Uint8Array(2));
    expect([...out]).toEqual([0, 0]);
  });

  it('fades the roof of the house the character stands in', () => {
    const out = roofsToFade(boxes, new Vector3(40, 30, 0), new Vector3(41, 0, 1), [0, 0]);
    expect(out).toEqual([0, 1]);
  });

  it('follows the house yaw', () => {
    // A long house turned 90°: its 10 m side runs along z.
    const turned = roofBoxOf({ ...house, width: 10, depth: 4, rot: Math.PI / 2 }, 0);
    const behind = new Vector3(0, 0, -7);
    expect(segmentHitsRoof(turned, new Vector3(0, 14, 22), behind.x, 1, behind.z)).toBe(true);
    expect(segmentHitsRoof(turned, new Vector3(9, 14, 22), 9, 1, -7)).toBe(false);
  });

  it('grows the volume by the capsule radius', () => {
    const box = roofBoxOf(house, 0);
    // A segment passing 0.3 m beside the overhang still counts, 1 m beside does not.
    expect(segmentHitsRoof(box, new Vector3(5.7, 4, 20), 5.7, 4, -20)).toBe(true);
    expect(segmentHitsRoof(box, new Vector3(6.4, 4, 20), 6.4, 4, -20)).toBe(false);
  });
});

describe('stepOpacity', () => {
  it('fades fully in the fade time and back', () => {
    let opacity = 1;
    for (let t = 0; t < ROOF_FADE_S; t += ROOF_FADE_S / 10) {
      opacity = stepOpacity(opacity, ROOF_FADE_OPACITY, ROOF_FADE_S / 10);
    }
    expect(opacity).toBeCloseTo(ROOF_FADE_OPACITY);
    expect(stepOpacity(opacity, ROOF_FADE_OPACITY, 1)).toBe(ROOF_FADE_OPACITY);
    expect(stepOpacity(ROOF_FADE_OPACITY, 1, ROOF_FADE_S / 2)).toBeCloseTo(0.6);
    expect(stepOpacity(0.5, 1, 10)).toBe(1);
    expect(stepOpacity(0.5, 1, -1)).toBe(0.5);
  });
});
