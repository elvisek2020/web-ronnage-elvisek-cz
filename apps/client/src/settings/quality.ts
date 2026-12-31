/**
 * Graphics quality presets (M4.4 §4.3, ADR 0013). Client presentation tuning, not game content, so
 * the table lives here (named, documented in the spec) rather than in content YAML.
 */
import {
  DEFAULT_RENDER_QUALITY,
  usesCanvasAntialias,
  type RenderQuality,
} from '../render/render-quality';
import { isTablet } from '../desktop/client-system';
import {
  DEFAULT_SETTINGS,
  QUALITY_PRESETS,
  type ClientSettings,
  type QualityPreset,
} from './settings-schema';

/** Preset → renderer values (spec §4.3 table; `high` = the renderer before M4.4). */
export const QUALITY_PROFILES: Readonly<Record<QualityPreset, Readonly<RenderQuality>>> =
  Object.freeze({
    low: Object.freeze({
      pixelRatioCap: 1,
      antialias: false,
      shadows: false,
      shadowMapSize: 512,
      // M6.2: cheap linear fog to 220 m (the 1 km world needs a longer view than 100 m).
      fogNear: 60,
      fogFar: 220,
      viewDistance: 320,
      // M4.3: the look before M4.3 (procedural figures and props, flat terrain).
      models: false,
      terrain: 'flat',
      propModels: false,
      waterAnimated: false,
      textureMaxPx: 256,
      maxAnimatedFigures: 12,
      animationLodDistanceM: 25,
      vegetationDensity: 1,
      // M4.3.1: cheap extras only (the sky dome is one draw call). No roof fade: it works on the
      // per-house roof meshes of the GLB house look (`propModels`), the merged procedural houses
      // of `low` have none.
      skyDome: true,
      shadowSoftness: 'hard',
      terrainDetail: false,
      waterDetail: false,
      groundCoverDensity: 0,
      groundCoverDistanceM: 0,
      treeLodDistanceM: 0,
      roofFade: false,
      // M4.10: no beams and static drop markers (the ground ring and the label stay).
      lootBeams: false,
      lootMotion: false,
      // M6.2: today's renderer plus the longer linear fog and the day cycle; no post-processing.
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
    }),
    medium: Object.freeze({
      // M6.2 round 1: pixel ratio 1 (FXAA smooths the edges; the dynamic resolution of the
      // renderer scales further down to 0.75 when the frame rate drops below 55 fps, M6.7: and for
      // fingers up to 1.25 while there is room).
      pixelRatioCap: 1,
      antialias: true,
      shadows: true,
      shadowMapSize: 1024,
      // M6.2: exponential height fog ends at 420 m; the far plane (1500 m, round 1) reaches the
      // whole mountain ring, so its far fade never cuts summits that the fog would keep.
      fogNear: 70,
      fogFar: 420,
      viewDistance: 1500,
      models: true,
      terrain: 'textured',
      propModels: true,
      // M6.2: rivers flow on medium too (one time uniform; W3 review).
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
      // Round 3: 24 (was 30), fill rate.
      groundCoverDistanceM: 24,
      // Round 1: full GLB trees to 30 m (was 40). Round 2: 32 m and at most 80 near plants.
      // Round 3: 28 m around the character (at most 90 plants; the mid band is lobed GLB far
      // variants of the same leaf style), within the 800k triangle budget. Round 4: 34 m and at
      // most 120 plants (the impostor far band freed ~200k triangles).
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
    }),
    high: Object.freeze({ ...DEFAULT_RENDER_QUALITY }),
  });

/**
 * What a device starts on when nobody has chosen there: „Střední“ on a tablet or a phone (the owner's decision,
 * his iPad draws 60 fps with it and 40 with „Vysoká“), the default everywhere else. A notebook with a touch
 * screen is a computer.
 */
export function firstQuality(client: { userAgent: string; maxTouchPoints: number }): QualityPreset {
  return isTablet(client) ? 'medium' : DEFAULT_SETTINGS.graphics.quality;
}

export function qualityProfile(preset: QualityPreset): RenderQuality {
  return QUALITY_PROFILES[preset];
}

/** „Šetřit baterii“: pictures a second. Half of what the screen shows: the steps are even, and half of the work is gone. */
export const SAVING_FPS = 30;
/** … and while nothing happens. */
export const SAVING_CALM_FPS = 15;

/**
 * What the renderer gets from the settings. „Šetřit baterii“ draws half as often, never finer than one point of the page (a tablet
 * may otherwise get 1.25, `DynamicResolution.fit`) and without the shadows of clouds that move over the land: the three things that cost the most
 * for the least one sees (docs/modules/client-shell.md).
 */
export function renderQualityOf({
  quality,
  saveBattery,
}: ClientSettings['graphics']): RenderQuality {
  const profile = qualityProfile(quality);
  if (!saveBattery) return profile;
  return {
    ...profile,
    maxFps: SAVING_FPS,
    calmFps: SAVING_CALM_FPS,
    pixelRatioCap: Math.min(profile.pixelRatioCap, 1),
    cloudShadows: false,
  };
}

/** Next preset for the title screen's round toggle: low → medium → high → low. */
export function nextQualityPreset(preset: QualityPreset): QualityPreset {
  const index = QUALITY_PRESETS.indexOf(preset);
  return QUALITY_PRESETS[(index + 1) % QUALITY_PRESETS.length] ?? 'high';
}

/** M6.7: the preset one step cheaper, null = there is none (`ui/touch/slow-offer.ts`). */
export function lowerQuality(preset: QualityPreset): QualityPreset | null {
  return QUALITY_PRESETS[QUALITY_PRESETS.indexOf(preset) - 1] ?? null;
}

/**
 * Time of a picture against „Vysoká“ with the same number of points, the dearer end of what was measured (Mac, 1080p, eight places:
 * „Vysoká“ 7.2–13.7 ms, „Střední“ 5.6–10, „Nízká“ 1.8–4.7).
 */
const PICTURE_COST: Readonly<Record<QualityPreset, number>> = { low: 0.35, medium: 0.77, high: 1 };
/** Share of that time that goes with the number of points (docs/modules/client-touch.md „Rychlost“). */
const POINTS_SHARE = 0.75;
/** What a computer should reach with the quality it is offered. */
export const OFFERED_FPS = 30;

/**
 * The quality to offer a computer that draws `fps` pictures a second: one step lower, or two where one would not bring it to `OFFERED_FPS`.
 * „Vysoká“ draws up to 1.5 × 1.5 points per point of the page on a dense screen (`deviceRatio`), so there a step helps more. Null = none is lower.
 */
export function offeredQuality(
  graphics: ClientSettings['graphics'],
  fps: number,
  deviceRatio: number,
): QualityPreset | null {
  const msOf = (quality: QualityPreset): number => {
    const { pixelRatioCap } = renderQualityOf({ ...graphics, quality });
    const points = Math.min(deviceRatio, pixelRatioCap) ** 2;
    return PICTURE_COST[quality] * (1 - POINTS_SHARE + POINTS_SHARE * points);
  };
  const now = msOf(graphics.quality);
  let offered = lowerQuality(graphics.quality);
  while (offered && (fps * now) / msOf(offered) < OFFERED_FPS) {
    const next = lowerQuality(offered);
    if (!next) break;
    offered = next;
  }
  return offered;
}

/**
 * True when switching from `from` to `to` needs a page reload to fully apply: canvas antialiasing
 * is a WebGL context attribute, everything else applies at runtime. Since M6.2 no preset uses it
 * (post-processing smooths the edges), so no switch of today's presets needs a reload.
 */
export function needsReload(from: QualityPreset, to: QualityPreset): boolean {
  return usesCanvasAntialias(qualityProfile(from)) !== usesCanvasAntialias(qualityProfile(to));
}
