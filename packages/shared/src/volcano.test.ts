import { describe, expect, it } from 'vitest';
import { CRATER } from './crater';
import { VOLCANO_LOOK, volcanoLook } from './volcano';

const look = (x: number, z: number) => volcanoLook(x, z, { basalt: 0, stream: 0, vein: 0 });
/** Point `r` metres from the middle, `deg` degrees from the back. */
const at = (deg: number, r: number): [number, number] => {
  const angle = Math.atan2(-CRATER.gap.z, -CRATER.gap.x) + (deg * Math.PI) / 180;
  return [CRATER.x + Math.cos(angle) * r, CRATER.z + Math.sin(angle) * r];
};

describe('volcano around Popelný kotel', () => {
  it('is the same every time, dark on its face, nothing on the floor, in the gap and far away', () => {
    expect(look(...at(80, 60))).toEqual(look(...at(80, 60)));
    for (let deg = -140; deg <= 140; deg += 10)
      expect(look(...at(deg, 56)).basalt, `${deg}°`).toBeGreaterThan(0.95);
    expect(look(...at(0, 20))).toEqual({ basalt: 0, stream: 0, vein: 99 });
    expect(look(...at(180, 60))).toEqual({ basalt: 0, stream: 0, vein: 99 });
    expect(look(...at(40, VOLCANO_LOOK.reach + 1)).basalt).toBe(0);
  });

  it('streams run from the crest over the foot, their veins end in the wall', () => {
    for (const { deg, reach, vein } of VOLCANO_LOOK.streams) {
      const across = (r: number) =>
        Array.from({ length: 41 }, (_, k) => look(...at(deg - 10 + k / 2, r)));
      expect(Math.max(...across(60).map(({ stream }) => stream)), `${deg}°`).toBeGreaterThan(0.9);
      expect(Math.max(...across(reach - 8).map(({ stream }) => stream)), `${deg}°`).toBeGreaterThan(
        0.5,
      );
      const glows = (r: number) => Math.min(...across(r).map((point) => point.vein)) < 0.4;
      expect(glows(56), `${deg}°`).toBe(vein > 0);
      expect(glows(VOLCANO_LOOK.foot), `${deg}°`).toBe(false);
    }
  });

  it('has its heart in the back wall', () => {
    const { deg, from, to } = VOLCANO_LOOK.heart;
    expect(look(...at(deg, (from + to) / 2)).vein).toBe(0);
    expect(look(...at(deg, CRATER.floorRadius)).vein).toBeGreaterThan(2);
  });
});
