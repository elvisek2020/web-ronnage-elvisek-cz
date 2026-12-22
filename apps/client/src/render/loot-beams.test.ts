/**
 * M4.10 (docs/milestones/M4.10.md §8.2): drop marker rules – quality gating, tones, beam sizes by
 * rarity, the expiry fade and blink, and the material cache (never one material per drop).
 */
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { QUALITY_PROFILES } from '../settings/quality';
import {
  BEAM_STYLES,
  BLINK_LOW,
  DIM_FACTOR,
  EXPIRY_FADE_TO,
  LootMarkers,
  MARKER_TONES,
  beamStyleOf,
  blinkFactor,
  expiryFade,
  expiryLabelOpacity,
  layRingOnGround,
  lootMarkerQuality,
  markerTone,
} from './loot-beams';

describe('loot marker quality', () => {
  it('low draws no beams and keeps markers still; medium and high draw both', () => {
    expect(lootMarkerQuality(QUALITY_PROFILES.low)).toEqual({ beams: false, motion: false });
    expect(lootMarkerQuality(QUALITY_PROFILES.medium)).toEqual({ beams: true, motion: true });
    expect(lootMarkerQuality(QUALITY_PROFILES.high)).toEqual({ beams: true, motion: true });
  });
});

describe('marker tone and size', () => {
  it('expiring wins over dim; own and unprotected drops are normal', () => {
    expect(markerTone({ mine: true, expiring: false })).toBe('normal');
    expect(markerTone({ mine: false, expiring: false })).toBe('dim');
    expect(markerTone({ mine: false, expiring: true })).toBe('expiring');
    expect(markerTone({ mine: true, expiring: true })).toBe('expiring');
  });

  it('beams grow with rarity; unknown rarities look common', () => {
    const heights = ['common', 'uncommon', 'rare', 'epic'].map((r) => beamStyleOf(r).heightM);
    expect([...heights].sort((a, b) => a - b)).toEqual(heights);
    expect(beamStyleOf('mythic')).toEqual(BEAM_STYLES.common);
  });
});

describe('expiry fade and blink', () => {
  it('fades linearly from 1 to the floor over the warning time, then holds', () => {
    expect(expiryFade(null, 5)).toBe(1);
    expect(expiryFade(0, 5)).toBe(1);
    expect(expiryFade(2.5, 5)).toBeCloseTo(1 - (1 - EXPIRY_FADE_TO) / 2);
    expect(expiryFade(5, 5)).toBeCloseTo(EXPIRY_FADE_TO);
    expect(expiryFade(9, 5)).toBeCloseTo(EXPIRY_FADE_TO);
    expect(expiryFade(1, 0)).toBe(EXPIRY_FADE_TO);
  });

  it('blinks at 2 Hz between the low point and full', () => {
    expect(blinkFactor(0)).toBeCloseTo(1);
    expect(blinkFactor(0.25)).toBeCloseTo(BLINK_LOW);
    expect(blinkFactor(0.5)).toBeCloseTo(1);
    expect(expiryLabelOpacity(5, 5, 0.25)).toBeCloseTo(EXPIRY_FADE_TO * BLINK_LOW);
  });
});

describe('LootMarkers material cache', () => {
  it('shares one material per kind × rarity × tone, whatever the number of drops', () => {
    const markers = new LootMarkers(() => '#4f95e8');
    const beams = Array.from({ length: 20 }, () => markers.beam('rare', 'normal'));
    const rings = Array.from({ length: 20 }, () => markers.ring('rare', 'normal'));
    expect(new Set(beams.map((b) => b.material)).size).toBe(1);
    expect(new Set(rings.map((r) => r.material)).size).toBe(1);
    expect(new Set(beams.map((b) => b.geometry)).size).toBe(1);
    expect(markers.materialCount).toBe(2);
    expect(beams[0]?.scale.y).toBe(BEAM_STYLES.rare?.heightM);
    for (const tone of MARKER_TONES) markers.retone(beams[0]!, 'beam', 'rare', tone);
    expect(markers.materialCount).toBe(4);
    markers.dispose();
    expect(markers.materialCount).toBe(0);
  });

  it('dims protected drops and blinks the expiring materials together', () => {
    const markers = new LootMarkers(() => '#ffffff');
    const normal = markers.ring('epic', 'normal');
    const dim = markers.ring('epic', 'dim');
    const expiring = markers.ring('epic', 'expiring');
    const opacity = (mesh: typeof normal) => (mesh.material as { opacity: number }).opacity;
    expect(opacity(dim)).toBeCloseTo(opacity(normal) * DIM_FACTOR);
    markers.update(0.25);
    expect(opacity(expiring)).toBeCloseTo(opacity(normal) * BLINK_LOW);
    expect(opacity(normal)).toBeGreaterThan(opacity(expiring));
    markers.dispose();
  });
});

describe('ring on a slope (M6.2)', () => {
  /** Smallest height of the outer ring edge above the ground. */
  const clearance = (heightAt: (x: number, z: number) => number, x: number, z: number) => {
    const markers = new LootMarkers(() => '#ffffff');
    const ring = markers.ring('common', 'normal');
    layRingOnGround(ring, x, z, heightAt);
    ring.position.x = x;
    ring.position.y += heightAt(x, z);
    ring.position.z = z;
    ring.updateMatrixWorld();
    const position = ring.geometry.getAttribute('position');
    let least = Number.POSITIVE_INFINITY;
    for (let i = 0; i < position.count; i++) {
      const p = new Vector3().fromBufferAttribute(position, i).applyMatrix4(ring.matrixWorld);
      least = Math.min(least, p.y - heightAt(p.x, p.z));
    }
    markers.dispose();
    return least;
  };

  it('stays above level ground and above the steepest walkable slope in every direction', () => {
    expect(clearance(() => 4, 10, 20)).toBeCloseTo(0.03);
    for (const [sx, sz] of [
      [0.15, 0],
      [-0.15, 0],
      [0, 0.15],
      [0.1, -0.1],
    ] as const) {
      expect(clearance((x, z) => 7 + sx * x + sz * z, 10, 20)).toBeGreaterThan(0.025);
    }
  });

  it('keeps the ring in front of small terrain bumps (polygon offset), not the beam', () => {
    const markers = new LootMarkers(() => '#ffffff');
    const offset = (mesh: { material: unknown }) =>
      (mesh.material as { polygonOffset: boolean }).polygonOffset;
    expect(offset(markers.ring('rare', 'normal'))).toBe(true);
    expect(offset(markers.beam('rare', 'normal'))).toBe(false);
    markers.dispose();
  });
});
