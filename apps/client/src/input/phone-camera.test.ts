import { describe, expect, it } from 'vitest';
import { CameraRig } from '../render/camera-rig';
import { bindPhoneCamera, phoneDistance, type PhonePage } from './phone-camera';

const pageOf = (innerWidth: number, innerHeight: number) => {
  let heard = () => undefined as void;
  const page = {
    innerWidth,
    innerHeight,
    screen: { width: 956, height: 440 },
    addEventListener: (_: string, listener: () => void) => void (heard = listener),
  };
  const size = (width: number, height: number) => {
    Object.assign(page, { innerWidth: width, innerHeight: height });
    heard();
  };
  return { page: page as unknown as PhonePage, size };
};
/** Pages of phones on their side (tools/touch-check). */
const HEIGHTS = [312, 325, 330, 380, 440];

describe('camera of a phone', () => {
  it('shows the character equally tall on every page, inside the limits of the rig', () => {
    for (const height of HEIGHTS) {
      const rig = new CameraRig();
      bindPhoneCamera(pageOf(956, height).page, rig);
      expect(rig.currentDistance / height).toBeCloseTo(phoneDistance(1), 6);
      expect(rig.currentDistance).toBeLessThan(new CameraRig().currentDistance);
    }
  });

  it('begins with the first page on its side and keeps what the player pinched', () => {
    const rig = new CameraRig();
    const { page, size } = pageOf(440, 760);
    bindPhoneCamera(page, rig);
    expect(rig.currentDistance).toBe(new CameraRig().currentDistance);
    size(956, 330);
    expect(rig.currentDistance).toBeCloseTo(phoneDistance(330), 6);
    rig.zoomBy(1.5);
    size(956, 380);
    expect(rig.currentDistance).toBeCloseTo(1.5 * phoneDistance(380), 6);
  });

  it('a keyboard and an upright page in between change nothing', () => {
    const rig = new CameraRig();
    const { page, size } = pageOf(956, 380);
    bindPhoneCamera(page, rig);
    size(956, 92);
    size(440, 760);
    size(956, 380);
    expect(rig.currentDistance).toBeCloseTo(phoneDistance(380), 6);
  });
});
