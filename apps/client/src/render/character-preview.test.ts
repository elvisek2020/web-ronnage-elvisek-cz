import type { EnvironmentVisuals } from '@ronnage/content-schema';
import {
  ACESFilmicToneMapping,
  DirectionalLight,
  HemisphereLight,
  NoToneMapping,
  Scene,
  SRGBColorSpace,
  type WebGLRenderer,
} from 'three';
import { describe, expect, it } from 'vitest';
import {
  PREVIEW_LIGHTS_UNTONED,
  previewLights,
  setupPreviewLighting,
  PREVIEW_AUTO_ROTATE_RAD_S,
  PREVIEW_AUTO_ROTATE_RESUME_S,
  PREVIEW_DEFAULT_PIXEL_RATIO_CAP,
  PREVIEW_FOV_DEG,
  PREVIEW_MAX_FRAME_S,
  autoRotationStep,
  dragAngle,
  haloAlpha,
  previewCameraDistance,
  previewPixelRatio,
  shouldAutoRotate,
  wrapAngle,
} from './character-preview';

describe('wrapAngle', () => {
  it('wraps into [-π, π)', () => {
    expect(wrapAngle(0)).toBe(0);
    expect(wrapAngle(Math.PI / 2)).toBeCloseTo(Math.PI / 2);
    expect(wrapAngle(Math.PI)).toBeCloseTo(-Math.PI);
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(-Math.PI);
    expect(wrapAngle(-Math.PI / 2 - 4 * Math.PI)).toBeCloseTo(-Math.PI / 2);
    expect(wrapAngle(Number.NaN)).toBe(0);
  });
});

describe('auto-rotation', () => {
  it('turns at the configured speed', () => {
    expect(autoRotationStep(0, 0.05, true)).toBeCloseTo(0.05 * PREVIEW_AUTO_ROTATE_RAD_S);
    expect(autoRotationStep(1, 0.05, false)).toBe(1);
  });

  it('clamps long or negative frame steps so a stalled tab does not jump', () => {
    expect(autoRotationStep(0, 10, true)).toBeCloseTo(
      PREVIEW_MAX_FRAME_S * PREVIEW_AUTO_ROTATE_RAD_S,
    );
    expect(autoRotationStep(0.5, -1, true)).toBe(0.5);
    expect(autoRotationStep(0.5, Number.NaN, true)).toBe(0.5);
  });

  it('wraps the angle', () => {
    const next = autoRotationStep(Math.PI - 0.001, 0.1, true);
    expect(next).toBeLessThan(0);
    expect(next).toBeGreaterThanOrEqual(-Math.PI);
  });

  it('never auto-rotates with reduced motion, while dragging or right after a drag', () => {
    const idle = { reducedMotion: false, dragging: false, sinceDragS: Number.POSITIVE_INFINITY };
    expect(shouldAutoRotate(idle)).toBe(true);
    expect(shouldAutoRotate({ ...idle, reducedMotion: true })).toBe(false);
    expect(shouldAutoRotate({ ...idle, dragging: true })).toBe(false);
    expect(shouldAutoRotate({ ...idle, sinceDragS: PREVIEW_AUTO_ROTATE_RESUME_S - 0.1 })).toBe(
      false,
    );
    expect(shouldAutoRotate({ ...idle, sinceDragS: PREVIEW_AUTO_ROTATE_RESUME_S })).toBe(true);
  });
});

describe('dragAngle', () => {
  it('turns once per container width, both directions', () => {
    expect(dragAngle(0, 0, 400)).toBe(0);
    expect(dragAngle(0, 100, 400)).toBeCloseTo(Math.PI / 2);
    expect(dragAngle(0, -100, 400)).toBeCloseTo(-Math.PI / 2);
    expect(dragAngle(0.3, 400, 400)).toBeCloseTo(0.3);
  });

  it('is not hypersensitive in narrow containers and survives bad input', () => {
    // 240 px minimum: 60 px in a 100 px wide container is a quarter turn, not more.
    expect(dragAngle(0, 60, 100)).toBeCloseTo(Math.PI / 2);
    expect(dragAngle(0, 60, Number.NaN)).toBeCloseTo(Math.PI / 2);
    expect(dragAngle(0.2, Number.NaN, 400)).toBeCloseTo(0.2);
  });
});

describe('previewPixelRatio', () => {
  it('caps the device pixel ratio by the quality preset', () => {
    expect(previewPixelRatio(3, 2)).toBe(2);
    expect(previewPixelRatio(3, 1.5)).toBe(1.5);
    expect(previewPixelRatio(1, 2)).toBe(1);
    expect(previewPixelRatio(2.5)).toBe(PREVIEW_DEFAULT_PIXEL_RATIO_CAP);
  });

  it('falls back on bad input', () => {
    expect(previewPixelRatio(Number.NaN, 2)).toBe(1);
    expect(previewPixelRatio(0, 2)).toBe(1);
    expect(previewPixelRatio(3, 0)).toBe(PREVIEW_DEFAULT_PIXEL_RATIO_CAP);
    expect(previewPixelRatio(3, Number.NaN)).toBe(PREVIEW_DEFAULT_PIXEL_RATIO_CAP);
  });
});

describe('previewCameraDistance', () => {
  const visibleHeight = (distance: number) =>
    2 * distance * Math.tan((PREVIEW_FOV_DEG * Math.PI) / 360);

  it('keeps the whole frame in view at any aspect', () => {
    for (const aspect of [0.5, 0.75, 1, 1.5, 2.5]) {
      const distance = previewCameraDistance(aspect, PREVIEW_FOV_DEG, 2, 2.5);
      expect(visibleHeight(distance)).toBeGreaterThanOrEqual(2 - 1e-9);
      expect(visibleHeight(distance) * aspect).toBeGreaterThanOrEqual(2.5 - 1e-9);
    }
  });

  it('moves back for portrait containers, not for wide ones', () => {
    const wide = previewCameraDistance(2);
    expect(previewCameraDistance(3)).toBeCloseTo(wide);
    expect(previewCameraDistance(0.6)).toBeGreaterThan(wide);
    expect(previewCameraDistance(Number.NaN)).toBeCloseTo(previewCameraDistance(1));
  });
});

describe('haloAlpha', () => {
  it('fades from the centre to transparent at the edge', () => {
    expect(haloAlpha(0)).toBeGreaterThan(200);
    expect(haloAlpha(0.5)).toBeLessThan(haloAlpha(0.2));
    expect(haloAlpha(1)).toBe(0);
    expect(haloAlpha(1.4)).toBe(0);
    expect(haloAlpha(Number.NaN)).toBe(0);
  });
});

describe('preview lighting (M4.3.1 §6.6)', () => {
  const environment = {
    lighting: {
      tone_mapping: 'aces',
      exposure: 1.05,
      sun: { color: '#fff0d6', intensity: 3.2, elevation_deg: 46, azimuth_deg: 225 },
      hemisphere: { sky: '#cfe3ff', ground: '#5f5a3e', intensity: 1.1 },
      ambient: { color: '#ffffff', intensity: 0.15 },
      shadow: { bias: -0.0004, normal_bias: 0.03, radius: 2, extent_m: 45 },
    },
  } as unknown as EnvironmentVisuals;

  it('derives a warm key, sky fill and cool rim from the world lighting', () => {
    expect(previewLights(null)).toBe(PREVIEW_LIGHTS_UNTONED);
    const lights = previewLights(environment);
    expect(lights.key.color).toBe('#fff0d6');
    expect(lights.key.intensity).toBeGreaterThan(2);
    expect(lights.hemisphere.sky).toBe('#cfe3ff');
    expect(lights.rim.intensity).toBeLessThan(lights.key.intensity);
    expect(lights.rim.color).not.toBe(lights.key.color);
  });

  it('applies the world colour pipeline and adds the three lights', () => {
    const renderer = {} as WebGLRenderer;
    const scene = new Scene();
    const { hemisphere, key, rim } = setupPreviewLighting(renderer, scene, environment);
    expect(renderer.outputColorSpace).toBe(SRGBColorSpace);
    expect(renderer.toneMapping).toBe(ACESFilmicToneMapping);
    expect(renderer.toneMappingExposure).toBe(1.05);
    expect(scene.children).toEqual([hemisphere, key, rim]);
    expect(hemisphere).toBeInstanceOf(HemisphereLight);
    expect(key).toBeInstanceOf(DirectionalLight);
    expect(key.color.getHexString()).toBe('fff0d6');

    const untoned = {} as WebGLRenderer;
    setupPreviewLighting(untoned, new Scene(), null);
    expect(untoned.toneMapping).toBe(NoToneMapping);
    expect(untoned.toneMappingExposure).toBe(1);
  });
});
