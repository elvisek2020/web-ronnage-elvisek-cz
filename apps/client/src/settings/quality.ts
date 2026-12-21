/**
 * Graphics quality presets (M4.4 §4.3, ADR 0013). Client presentation tuning, not game content, so
 * the table lives here (named, documented in the spec) rather than in content YAML.
 */
import { DEFAULT_RENDER_QUALITY, type RenderQuality } from '../render/render-quality';
import { QUALITY_PRESETS, type QualityPreset } from './settings-schema';

/** Preset → renderer values (spec §4.3 table; `high` = the renderer before M4.4). */
export const QUALITY_PROFILES: Readonly<Record<QualityPreset, Readonly<RenderQuality>>> =
  Object.freeze({
    low: Object.freeze({
      pixelRatioCap: 1,
      antialias: false,
      shadows: false,
      shadowMapSize: 512,
      fogNear: 35,
      fogFar: 100,
      viewDistance: 140,
      // M4.3: the look before M4.3 (procedural figures and props, flat terrain).
      models: false,
      terrain: 'flat',
      propModels: false,
      waterAnimated: false,
      textureMaxPx: 256,
      maxAnimatedFigures: 12,
      animationLodDistanceM: 25,
      vegetationDensity: 1,
    }),
    medium: Object.freeze({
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
    }),
    high: Object.freeze({ ...DEFAULT_RENDER_QUALITY }),
  });

export function qualityProfile(preset: QualityPreset): RenderQuality {
  return QUALITY_PROFILES[preset];
}

/** Next preset for the title screen's round toggle: low → medium → high → low. */
export function nextQualityPreset(preset: QualityPreset): QualityPreset {
  const index = QUALITY_PRESETS.indexOf(preset);
  return QUALITY_PRESETS[(index + 1) % QUALITY_PRESETS.length] ?? 'high';
}

/**
 * True when switching from `from` to `to` needs a page reload to fully apply: antialias is a
 * WebGL context attribute, everything else applies at runtime.
 */
export function needsReload(from: QualityPreset, to: QualityPreset): boolean {
  return qualityProfile(from).antialias !== qualityProfile(to).antialias;
}
