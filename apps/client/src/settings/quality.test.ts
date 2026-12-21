import { describe, expect, it } from 'vitest';
import { DEFAULT_RENDER_QUALITY, type RenderQuality } from '../render/render-quality';
import { sameRenderQuality } from '../render/renderer';
import { QUALITY_PROFILES, needsReload, nextQualityPreset, qualityProfile } from './quality';
import { QUALITY_PRESETS } from './settings-schema';

const NUMERIC: ReadonlyArray<keyof RenderQuality> = [
  'pixelRatioCap',
  'shadowMapSize',
  'fogNear',
  'fogFar',
  'viewDistance',
];
const BOOLEAN: ReadonlyArray<keyof RenderQuality> = ['antialias', 'shadows'];

describe('QUALITY_PROFILES', () => {
  it('matches the spec table', () => {
    expect(QUALITY_PROFILES).toEqual({
      low: {
        pixelRatioCap: 1,
        antialias: false,
        shadows: false,
        shadowMapSize: 512,
        fogNear: 35,
        fogFar: 100,
        viewDistance: 140,
      },
      medium: {
        pixelRatioCap: 1.5,
        antialias: true,
        shadows: true,
        shadowMapSize: 1024,
        fogNear: 50,
        fogFar: 130,
        viewDistance: 220,
      },
      high: DEFAULT_RENDER_QUALITY,
    });
  });

  it('high equals the renderer before M4.4', () => {
    expect(qualityProfile('high')).toEqual(DEFAULT_RENDER_QUALITY);
  });

  it('is monotonic: a lower preset is never better in any field', () => {
    for (let i = 1; i < QUALITY_PRESETS.length; i++) {
      const lower = qualityProfile(QUALITY_PRESETS[i - 1] ?? 'low');
      const higher = qualityProfile(QUALITY_PRESETS[i] ?? 'high');
      for (const field of NUMERIC) {
        expect(lower[field] as number).toBeLessThanOrEqual(higher[field] as number);
      }
      for (const field of BOOLEAN) {
        if (lower[field]) expect(higher[field]).toBe(true);
      }
    }
  });

  it('keeps fog inside the view distance', () => {
    for (const preset of QUALITY_PRESETS) {
      const q = qualityProfile(preset);
      expect(q.viewDistance).toBeGreaterThanOrEqual(q.fogFar);
      expect(q.fogFar).toBeGreaterThan(q.fogNear);
      expect(q.fogNear).toBeGreaterThan(0);
      expect(q.pixelRatioCap).toBeGreaterThanOrEqual(1);
    }
  });

  it('is frozen', () => {
    expect(Object.isFrozen(QUALITY_PROFILES)).toBe(true);
    expect(Object.isFrozen(QUALITY_PROFILES.low)).toBe(true);
  });
});

describe('nextQualityPreset', () => {
  it('cycles low → medium → high → low', () => {
    expect(nextQualityPreset('low')).toBe('medium');
    expect(nextQualityPreset('medium')).toBe('high');
    expect(nextQualityPreset('high')).toBe('low');
  });
});

describe('needsReload', () => {
  it('is true only when antialias differs', () => {
    expect(needsReload('high', 'low')).toBe(true);
    expect(needsReload('low', 'medium')).toBe(true);
    expect(needsReload('high', 'medium')).toBe(false);
    expect(needsReload('medium', 'high')).toBe(false);
    for (const preset of QUALITY_PRESETS) expect(needsReload(preset, preset)).toBe(false);
  });
});

describe('sameRenderQuality', () => {
  it('compares profiles field by field', () => {
    expect(sameRenderQuality(qualityProfile('high'), { ...DEFAULT_RENDER_QUALITY })).toBe(true);
    expect(sameRenderQuality(qualityProfile('high'), qualityProfile('medium'))).toBe(false);
    expect(
      sameRenderQuality(qualityProfile('low'), { ...qualityProfile('low'), fogFar: 101 }),
    ).toBe(false);
  });
});
