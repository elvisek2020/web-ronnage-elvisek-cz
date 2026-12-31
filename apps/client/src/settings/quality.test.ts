import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RENDER_QUALITY,
  usesCanvasAntialias,
  type RenderQuality,
} from '../render/render-quality';
import { sameRenderQuality } from '../render/renderer';
import {
  QUALITY_PROFILES,
  firstQuality,
  lowerQuality,
  needsReload,
  nextQualityPreset,
  offeredQuality,
  qualityProfile,
  renderQualityOf,
  SAVING_FPS,
} from './quality';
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
  // M6.2
  'terrainDetailM',
  'propViewM',
  'landmarkViewM',
  'particleBudget',
  'nightLightPool',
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
  // M6.2
  'vegetationWind',
  'cloudShadows',
  'weatherEffects',
];

describe('QUALITY_PROFILES', () => {
  it('matches the spec table', () => {
    expect(QUALITY_PROFILES).toEqual({
      low: {
        pixelRatioCap: 1,
        antialias: false,
        shadows: false,
        shadowMapSize: 512,
        fogNear: 60,
        fogFar: 220,
        viewDistance: 320,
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
        lootBeams: false,
        lootMotion: false,
        terrainDetailM: 140,
        propViewM: 160,
        landmarkViewM: 600,
        vegetationWind: false,
        fogMode: 'linear',
        cloudShadows: false,
        postProcessing: 'none',
        particleBudget: 0,
        weatherEffects: false,
        nightLightPool: 0,
        maxFps: null,
        calmAfterS: 3,
        calmFps: 30,
        coveredFps: 30,
      },
      medium: {
        pixelRatioCap: 1,
        antialias: true,
        shadows: true,
        shadowMapSize: 1024,
        fogNear: 70,
        fogFar: 420,
        viewDistance: 1500,
        models: true,
        terrain: 'textured',
        propModels: true,
        waterAnimated: true,
        textureMaxPx: 512,
        maxAnimatedFigures: 24,
        animationLodDistanceM: 30,
        vegetationDensity: 0.7,
        skyDome: true,
        shadowSoftness: 'hard',
        terrainDetail: true,
        waterDetail: true,
        groundCoverDensity: 0.5,
        groundCoverDistanceM: 24,
        treeLodDistanceM: 34,
        roofFade: true,
        lootBeams: true,
        lootMotion: true,
        terrainDetailM: 220,
        propViewM: 260,
        landmarkViewM: 900,
        vegetationWind: true,
        fogMode: 'height',
        cloudShadows: true,
        postProcessing: 'fxaa',
        particleBudget: 1500,
        weatherEffects: true,
        nightLightPool: 4,
        maxFps: null,
        calmAfterS: 3,
        calmFps: 30,
        coveredFps: 30,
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
  it('canvas antialiasing is used only without post-processing', () => {
    expect(usesCanvasAntialias({ antialias: true, postProcessing: 'none' })).toBe(true);
    expect(usesCanvasAntialias({ antialias: false, postProcessing: 'none' })).toBe(false);
    expect(usesCanvasAntialias({ antialias: true, postProcessing: 'fxaa' })).toBe(false);
    expect(usesCanvasAntialias({ antialias: true, postProcessing: 'full' })).toBe(false);
  });

  it('is true only when the canvas antialiasing differs: never between the M6.2 presets', () => {
    for (const from of QUALITY_PRESETS) {
      for (const to of QUALITY_PRESETS) {
        expect(needsReload(from, to), `${from} → ${to}`).toBe(false);
      }
    }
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

describe('firstQuality', () => {
  const MAC =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
  const of = (userAgent: string, maxTouchPoints: number) =>
    firstQuality({ userAgent, maxTouchPoints });

  it('is medium on an iPad, in Safari and in its icon, and on other tablets and phones', () => {
    expect(of(`${MAC} Version/27.3 Safari/605.1.15`, 5)).toBe('medium');
    // The icon leaves the browser out of its name.
    expect(of(MAC, 5)).toBe('medium');
    expect(of('Mozilla/5.0 (Linux; Android 16; Tab) Chrome/150.0.0.0 Safari/537.36', 5)).toBe(
      'medium',
    );
  });

  it('stays what it was on computers, with a touch screen or without', () => {
    expect(of(`${MAC} Version/27.3 Safari/605.1.15`, 0)).toBe('high');
    for (const system of ['Windows NT 10.0; Win64; x64', 'X11; Linux x86_64', 'X11; CrOS x86_64']) {
      for (const touch of [0, 1, 10]) {
        expect(of(`Mozilla/5.0 (${system}) Chrome/150.0.0.0 Safari/537.36`, touch)).toBe('high');
      }
    }
    expect(of(`${MAC} RonnAge/1.0.0 Chrome/150.0.0.0 Electron/45.8.2 Safari/537.36`, 0)).toBe(
      'high',
    );
  });
});

describe('renderQualityOf („Šetřit baterii“)', () => {
  it('is the preset itself while the switch is off', () => {
    for (const quality of QUALITY_PRESETS)
      expect(renderQualityOf({ quality, saveBattery: false })).toBe(qualityProfile(quality));
  });

  it('draws half as often, never finer than the page and without the shadows of clouds, else the same', () => {
    for (const quality of QUALITY_PRESETS) {
      expect(renderQualityOf({ quality, saveBattery: true })).toEqual({
        ...qualityProfile(quality),
        ...{ maxFps: SAVING_FPS, calmFps: 15, pixelRatioCap: 1, cloudShadows: false },
      });
    }
  });
});

it('lowerQuality goes one step down and ends at „Nízká“ (M6.7)', () => {
  expect(QUALITY_PRESETS.map(lowerQuality)).toEqual([null, 'low', 'medium']);
});

describe('offeredQuality: what a slow computer is offered', () => {
  const offered = (
    quality: 'low' | 'medium' | 'high',
    fps: number,
    ratio = 1,
    saveBattery = false,
  ) => offeredQuality({ quality, saveBattery }, fps, ratio);

  it('one step lower where that brings it to 30 pictures, else „Nízká“', () => {
    expect([40, 30, 24, 23, 15, 4].map((fps) => offered('high', fps))).toEqual([
      ...['medium', 'medium', 'medium'],
      ...['low', 'low', 'low'],
    ]);
    expect([40, 10, 2].map((fps) => offered('medium', fps))).toEqual(['low', 'low', 'low']);
    expect(offered('low', 10)).toBeNull();
  });

  it('counts the points: on a dense screen a step helps more, not while „Šetřit baterii“ draws no finer', () => {
    expect(offered('high', 15, 1.25)).toBe('low');
    expect(offered('high', 18, 1.25)).toBe('medium');
    expect(offered('high', 13, 1.5)).toBe('medium');
    expect(offered('high', 13, 3)).toBe('medium');
    expect(offered('high', 10, 3)).toBe('low');
    expect(offered('high', 13, 3, true)).toBe('low');
  });
});
