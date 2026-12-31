import { describe, expect, it } from 'vitest';
import {
  CAMERA_MOVE_M,
  LOW_NEAR_M,
  NEAR_MOVE_M,
  PLANT_NEAR_PARS,
  PLANT_PRESENT_PARS,
  dropFar,
  dropNear,
  farShare,
  nearQueue,
  nearShare,
  nearUsed,
  nextReach,
  presentShare,
} from './plant-forms';

const REACH = 34;
/** One frame of a run (m). */
const STEP = 0.15;

describe('the change from the far form of a plant to the near one', () => {
  it('is whole near the character and near the camera, and nowhere sudden', () => {
    expect(nearShare(5, 20, REACH, false)).toBe(1);
    expect(nearShare(60, 5, REACH, false)).toBe(1); // right in front of a camera far from the character
    expect(nearShare(REACH, 60, REACH, false)).toBe(0);
    expect(nearShare(5, 15, REACH, true)).toBe(1);
    expect(nearShare(5, LOW_NEAR_M, REACH, true)).toBe(0); // leaves turn to specks farther out
    expect(nearShare(0, 0, 0, false)).toBe(0); // `low` has no near forms
    for (const low of [false, true])
      for (let m = 0; m < 60; m += STEP)
        expect(
          Math.abs(nearShare(m, m, REACH, low) - nearShare(m + STEP, m + STEP, REACH, low)),
        ).toBeLessThan(0.025);
  });

  it('finds every plant it draws in the near set until the next rebuild', () => {
    // Both points move as far as they may; a plant anywhere is either in the set or not to be seen near.
    for (const low of [false, true])
      for (let body = 0; body < 50; body += 0.5)
        for (let camera = 0; camera < 50; camera += 0.5) {
          if (nearQueue(body, camera, REACH, low) !== null) continue;
          expect(nearShare(body - NEAR_MOVE_M, camera - CAMERA_MOVE_M, REACH, low)).toBe(0);
        }
    // In a thicket the set ends sooner, and the circle with it.
    const full = 25;
    for (const [walked, turned] of [
      [0, 0],
      [2, 1],
      [1, 5],
    ] as const) {
      const reach = nextReach(0, REACH, full, nearUsed(walked, turned), 0);
      for (let body = 0; body < 50; body += 0.5)
        for (let camera = 0; camera < 50; camera += 0.5)
          if ((nearQueue(body, camera, REACH, false) ?? Infinity) >= full)
            expect(nearShare(body - walked, camera - turned, reach, false)).toBe(0);
    }
  });

  it('lets the circle follow softly where the set is full', () => {
    expect(nextReach(0, REACH, 60, 0, 0)).toBe(REACH);
    expect(nextReach(REACH, REACH, 30, 1, STEP)).toBe(29);
    expect(nextReach(20, REACH, 30, 0, STEP)).toBeCloseTo(20 + STEP / 2);
    expect(nextReach(20, REACH, 30, 0, 0)).toBe(20); // nobody moves, nothing changes
    expect(nextReach(20, REACH, 30, 0, 200)).toBe(30); // a journey
  });

  it('leaves plants out one by one in the distance, never near the change of form', () => {
    for (const low of [false, true]) {
      expect(farShare(low ? LOW_NEAR_M : 38, low, 0.7, 260)).toBe(1);
      let before = 1;
      for (let m = 0; m < 300; m += STEP) {
        const share = farShare(m, low, 0.7, 260);
        expect(share).toBeLessThanOrEqual(before);
        expect(before - share).toBeLessThan(0.002);
        before = share;
      }
      expect(before).toBeCloseTo(0.7 * 0.6);
    }
    expect(presentShare(0.99, 1)).toBe(1);
    expect(presentShare(0.7, 0.5)).toBe(0);
    expect(presentShare(0.3, 0.5)).toBe(1);
  });

  it('draws every point of the plant in exactly one of the two forms', () => {
    // The same grain and the same share; one keeps what the other drops.
    expect(dropNear('k')).toContain('>= k ) discard;');
    expect(dropFar('k')).toContain('< k ) discard;');
    const grain = (text: string) =>
      text.slice(text.indexOf('&&') + 2, text.indexOf('gl_FragCoord'));
    expect(grain(dropNear('k'))).toBe(grain(dropFar('k')));
    expect(PLANT_NEAR_PARS).toContain('26.000');
    expect(PLANT_PRESENT_PARS).toContain('vec2( 50.000, 110.000 )');
  });
});
