import { MathUtils, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { arrivalViewAt } from './arrival-view';
import { CameraRig } from './camera-rig';

const VIEW = { look_deg: 90, tilt_deg: 27, distance_m: 16, radius_m: 9 };
const STONES = [
  { id: 'lipovec', x: 60, z: 130 },
  { id: 'kotvin', x: 508, z: 1299 },
];

describe('arrival at a waystone (M6.3)', () => {
  it('takes the view of the stone beside the character, from the landing ring and the respawn point', () => {
    for (const [x, z] of [
      [511, 1299],
      [505, 1299],
      [508, 1303],
      [508, 1295],
      [514, 1303.5],
    ] as const)
      expect(arrivalViewAt({ kotvin: VIEW }, STONES, x, z)).toBe(VIEW);
  });

  it('leaves the camera alone elsewhere', () => {
    expect(arrivalViewAt({ kotvin: VIEW }, STONES, 540, 1310)).toBeNull();
    expect(arrivalViewAt({ kotvin: VIEW }, STONES, 60, 131)).toBeNull();
    expect(arrivalViewAt(undefined, STONES, 508, 1299)).toBeNull();
  });

  it('is the own view of the player at once: looking east, the camera stands west of the character', () => {
    const rig = new CameraRig();
    rig.target.set(511, 0, 1300);
    rig.playVista(180, 20, 40, 5);
    rig.setView(VIEW.look_deg, VIEW.tilt_deg, VIEW.distance_m);
    expect(rig.vistaActive).toBe(false);
    const at = rig.position(new Vector3());
    expect(at.x).toBeCloseTo(511 - 16 * Math.cos(MathUtils.degToRad(27)), 5);
    expect(at.z).toBeCloseTo(1300, 5);
    expect(at.y).toBeCloseTo(16 * Math.sin(MathUtils.degToRad(27)), 5);
    rig.zoom(-1);
    expect(rig.currentDistance).toBeCloseTo(16 / 1.1, 5);
  });
});
