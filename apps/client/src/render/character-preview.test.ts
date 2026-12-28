import { describe, expect, it } from 'vitest';
import {
  PREVIEW_DEFAULT_PIXEL_RATIO_CAP,
  PREVIEW_FOV_DEG,
  PREVIEW_MAX_FRAME_S,
  PREVIEW_POSES,
  changeFront,
  contactAlpha,
  dragAngle,
  frameDue,
  haloAlpha,
  previewCameraDistance,
  previewPixelRatio,
  stepTurn,
  turnYaw,
  wrapAngle,
  type TurnState,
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

describe('turn of the figure', () => {
  const turn = (over: Partial<TurnState> = {}): TurnState => ({
    front: 0.3,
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

  it('stands still at the front view of every class, its face towards the viewer', () => {
    for (const { yaw } of Object.values(PREVIEW_POSES)) {
      const state = turn({ front: yaw });
      run(state, 20, (now) => expect(now).toBeCloseTo(yaw));
      expect(Math.abs(yaw)).toBeLessThan(0.5);
    }
  });

  it('keeps the view the player turned it to, then eases back without a jump', () => {
    const state = turn({ offset: 2.5, held: true });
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
    const state = turn({ offset: 0.2 });
    const yaw = turnYaw(state);
    changeFront(state, -0.5);
    expect(turnYaw(state)).toBeCloseTo(yaw);
    run(state, 3);
    expect(state.offset).toBe(0);
  });

  it('clamps long, negative and broken frame steps', () => {
    for (const [dt, taken] of [
      [10, PREVIEW_MAX_FRAME_S],
      [-1, 0],
      [Number.NaN, 0],
    ] as const) {
      const [state, same] = [turn({ offset: 1 }), turn({ offset: 1 })];
      stepTurn(state, dt);
      stepTurn(same, taken);
      expect(state.offset).toBe(same.offset);
    }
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
