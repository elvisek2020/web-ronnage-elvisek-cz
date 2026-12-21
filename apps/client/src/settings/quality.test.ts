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
  'textureMaxPx',
  'maxAnimatedFigures',
  'animationLodDistanceM',
  'groundCoverDensity',
  'groundCoverDistanceM',
  'treeLodDistanceM',
];
const BOOLEAN: ReadonlyArray<keyof RenderQuality> = [
  'antialias',
  'shadows',
  'models',
  'propModels',
  'waterAnimated',
  'skyDome',
  'terrainDetail',
  'waterDetail',
  'roofFade',
];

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
        models: false,
        terrain: 'flat',
        propModels: false,
        waterAnimated: false,
        textureMaxPx: 256,
        maxAnimatedFigures: 12,
        animationLodDistanceM: 25,
        vegetationDensity: 1,
        skyDome: true,
        shadowSoftness: 'hard',
        terrainDetail: false,
        waterDetail: false,
        groundCoverDensity: 0,
        groundCoverDistanceM: 0,
        treeLodDistanceM: 0,
        roofFade: false,
      },
      medium: {
        pixelRatioCap: 1.5,
        antialias: true,
        shadows: true,
        shadowMapSize: 1024,
        fogNear: 50,
        fogFar: 130,
        viewDistance: 220,
        models: true,
        terrain: 'textured',
        propModels: true,
        waterAnimated: false,
        textureMaxPx: 512,
        maxAnimatedFigures: 24,
        animationLodDistanceM: 30,
        vegetationDensity: 0.7,
        skyDome: true,
        shadowSoftness: 'hard',
        terrainDetail: true,
        waterDetail: true,
        groundCoverDensity: 0.5,
        groundCoverDistanceM: 30,
        treeLodDistanceM: 40,
        roofFade: true,
      },
      high: DEFAULT_RENDER_QUALITY,
    });
  });

  it('high equals the default render quality', () => {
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

  it('keeps the look before M4.3 on low and everything M4.3 on high (§7.6)', () => {
    const low = qualityProfile('low');
    expect([low.models, low.terrain, low.propModels, low.waterAnimated]).toEqual([
      false,
      'flat',
      false,
      false,
    ]);
    // Low draws every procedural bush (thinning only matters for the GLB look).
    expect(low.vegetationDensity).toBe(1);
    const medium = qualityProfile('medium');
    expect([medium.models, medium.terrain, medium.propModels]).toEqual([true, 'textured', true]);
    expect(medium.vegetationDensity).toBeGreaterThan(0);
    expect(medium.vegetationDensity).toBeLessThan(1);
    const high = qualityProfile('high');
    expect([high.terrain, high.waterAnimated, high.vegetationDensity]).toEqual([
      'textured',
      true,
      1,
    ]);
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
