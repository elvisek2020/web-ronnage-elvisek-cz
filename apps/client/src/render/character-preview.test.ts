import type { EnvironmentVisuals } from '@ronnage/content-schema';
import {
  ACESFilmicToneMapping,
  DirectionalLight,
  HemisphereLight,
  NoToneMapping,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector3,
  type WebGLRenderer,
} from 'three';
import { describe, expect, it } from 'vitest';
import {
  PREVIEW_LIGHTS_UNTONED,
  previewLights,
  setupPreviewLighting,
  PREVIEW_DEFAULT_PIXEL_RATIO_CAP,
  PREVIEW_FOV_DEG,
  PREVIEW_FRAMINGS,
  PREVIEW_MAX_FRAME_S,
  PREVIEW_POSES,
  PREVIEW_SWAY_PERIOD_S,
  changeFront,
  contactAlpha,
  dragAngle,
  frameDue,
  haloAlpha,
  placePreviewCamera,
  previewCameraDistance,
  previewPixelRatio,
  stepTurn,
  turnYaw,
  wrapAngle,
  type TurnState,
} from './character-preview';
import { CHARACTER_MODEL_HEIGHT } from './character-model';
import { PREVIEW_REACH } from './preview-reach-fixture';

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

describe('turn of the figure (M4.14: a sway around the front, never the back)', () => {
  const turn = (over: Partial<TurnState> = {}): TurnState => ({
    front: 0.3,
    sway: 0.4,
    swayS: 0,
    offset: 0,
    held: false,
    ...over,
  });
  const run = (state: TurnState, seconds: number, each?: (yaw: number) => void) => {
    for (let t = 0; t < seconds; t += 0.05) {
      stepTurn(state, 0.05);
      each?.(turnYaw(state));
    }
  };

  it('starts at the front view and stays within the sway on both sides', () => {
    const state = turn();
    expect(turnYaw(state)).toBeCloseTo(0.3);
    let low = Infinity;
    let high = -Infinity;
    run(state, 2 * PREVIEW_SWAY_PERIOD_S, (yaw) => {
      low = Math.min(low, yaw);
      high = Math.max(high, yaw);
    });
    expect(high).toBeCloseTo(0.3 + 0.4, 2);
    expect(low).toBeCloseTo(0.3 - 0.4, 2);
  });

  it('shows the face of every class over the whole sway', () => {
    for (const pose of Object.values(PREVIEW_POSES)) {
      expect(Math.abs(pose.yaw) + pose.sway).toBeLessThan((65 * Math.PI) / 180);
    }
  });

  it('keeps the view the player turned it to, then eases back without a jump', () => {
    const state = turn({ swayS: 2, offset: 2.5, held: true });
    const yaw = turnYaw(state);
    run(state, 5);
    expect(turnYaw(state)).toBe(yaw);
    state.held = false;
    let last = yaw;
    run(state, 2, (next) => {
      expect(Math.abs(wrapAngle(next - last))).toBeLessThan(0.65);
      last = next;
    });
    expect(state.offset).toBeCloseTo(0, 3);
  });

  it('changes to the front view of another class without a jump', () => {
    const state = turn({ swayS: 1, offset: 0.2 });
    const yaw = turnYaw(state);
    changeFront(state, { yaw: -0.5, sway: 0.1 });
    expect(turnYaw(state)).toBeCloseTo(yaw);
    run(state, 3);
    expect(state.offset).toBe(0);
  });

  it('clamps long, negative and broken frame steps', () => {
    for (const [dt, moved] of [
      [10, PREVIEW_MAX_FRAME_S],
      [-1, 0],
      [Number.NaN, 0],
    ] as const) {
      const state = turn();
      stepTurn(state, dt);
      expect(state.swayS).toBeCloseTo(moved);
    }
  });
});

describe('the figure inside its canvas (M4.14 polish round 2)', () => {
  /** Projected bounds (NDC) of the figure with its gear over the whole sway. */
  const bounds = (
    style: keyof typeof PREVIEW_POSES,
    place: 'window' | 'lobby',
    width: number,
    height: number,
  ) => {
    const pose = PREVIEW_POSES[style];
    const camera = new PerspectiveCamera(PREVIEW_FOV_DEG, 1, 0.1, 50);
    placePreviewCamera(camera, width, height, place, pose.middleX);
    camera.updateMatrixWorld();
    const up = new Vector3(0, 1, 0);
    const out = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity };
    for (let i = -8; i <= 8; i += 1) {
      for (const point of PREVIEW_REACH[style]) {
        const at = new Vector3(...point).applyAxisAngle(up, pose.yaw + (pose.sway * i) / 8);
        at.project(camera);
        out.left = Math.min(out.left, at.x);
        out.right = Math.max(out.right, at.x);
        out.bottom = Math.min(out.bottom, at.y);
        out.top = Math.max(out.top, at.y);
      }
    }
    return out;
  };

  // The canvas of the window at place 48, 36 and 32, and the lobby stage at 1024 and 1280 px.
  it.each([
    ['attack_melee', 'window', 187, 355],
    ['attack_melee', 'window', 141, 267],
    ['attack_melee', 'window', 125, 237],
    ['attack_cast', 'window', 187, 355],
    ['attack_cast', 'window', 125, 237],
    ['attack_melee', 'lobby', 420, 560],
    ['attack_cast', 'lobby', 420, 560],
    ['attack_melee', 'lobby', 640, 560],
  ] as const)('%s in the %s at %i × %i px', (style, place, width, height) => {
    const { left, right, bottom, top } = bounds(style, place, width, height);
    expect(left).toBeGreaterThan(-0.94);
    expect(right).toBeLessThan(0.94);
    expect(bottom).toBeGreaterThan(-0.96);
    expect(top).toBeLessThan(0.96);
    if (place === 'window') expect(Math.abs(left + right)).toBeLessThan(0.1);
  });
});

describe('contactAlpha', () => {
  it('is darkest under the figure and gone at the edge', () => {
    expect(contactAlpha(0)).toBe(255);
    expect(contactAlpha(0.7)).toBeLessThan(contactAlpha(0.3));
    expect(contactAlpha(1)).toBe(0);
    expect(contactAlpha(Number.NaN)).toBe(0);
  });
});

describe('frameDue (M4.14 frame cap)', () => {
  it('draws every display frame without a cap', () => {
    expect(frameDue(1000.1, 1000)).toBe(true);
    expect(frameDue(1000, null, 30)).toBe(true);
  });

  it('halves a 60 Hz display to 30 fps and thins faster ones', () => {
    const drawn = (hz: number, cap: number) => {
      let last: number | null = null;
      let count = 0;
      for (let i = 0; i < hz; i += 1) {
        const now = (i * 1000) / hz;
        if (!frameDue(now, last, cap)) continue;
        last = now;
        count += 1;
      }
      return count;
    };
    expect(drawn(60, 30)).toBe(30);
    expect(drawn(120, 30)).toBe(30);
    expect(drawn(144, 30)).toBeLessThanOrEqual(36);
    expect(drawn(24, 30)).toBe(24);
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
    // M4.14: a low front fill, so black cloth keeps its folds; clearly weaker than the key.
    expect(lights.fill.intensity).toBeGreaterThan(0);
    expect(lights.fill.intensity).toBeLessThan(lights.key.intensity / 2);
  });

  it('applies the world colour pipeline and adds the lights', () => {
    const renderer = {} as WebGLRenderer;
    const scene = new Scene();
    const { hemisphere, key, rim, fill } = setupPreviewLighting(renderer, scene, environment);
    expect(renderer.outputColorSpace).toBe(SRGBColorSpace);
    expect(renderer.toneMapping).toBe(ACESFilmicToneMapping);
    expect(renderer.toneMappingExposure).toBe(1.05);
    expect(scene.children).toEqual([hemisphere, key, rim, fill]);
    expect(hemisphere).toBeInstanceOf(HemisphereLight);
    expect(key).toBeInstanceOf(DirectionalLight);
    expect(key.color.getHexString()).toBe('fff0d6');

    const untoned = {} as WebGLRenderer;
    setupPreviewLighting(untoned, new Scene(), null);
    expect(untoned.toneMapping).toBe(NoToneMapping);
    expect(untoned.toneMappingExposure).toBe(1);
  });
});

describe('lobby framing (M4.14 §5.4)', () => {
  it('shows the figure on about two thirds of the stage with the feet near its bottom', () => {
    const { frameHeight, targetY } = PREVIEW_FRAMINGS.lobby;
    expect(CHARACTER_MODEL_HEIGHT / frameHeight).toBeGreaterThan(0.6);
    expect(CHARACTER_MODEL_HEIGHT / frameHeight).toBeLessThan(0.7);
    // Feet (y = 0) from the top of the canvas, as a share of its height (lobby.css aims for 85 %).
    expect(0.5 + targetY / frameHeight).toBeCloseTo(0.85, 1);
  });
});
