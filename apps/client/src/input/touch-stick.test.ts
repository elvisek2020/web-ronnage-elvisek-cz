import { steerAngleOfHeading } from '@ronnage/shared';
import { describe, expect, it, vi } from 'vitest';
import { localSteerAngle, steerHeading, type MoveAxes } from './steer-keys';
import { STICK_RUN, stickAxes, TouchStick, type StickPlace } from './touch-stick';

const RADIUS = 76;
const at = (share: number, running = false) => stickAxes(0, -share * RADIUS, RADIUS, running);

describe('stickAxes', () => {
  it('goes exactly where the keys go, from every side of the camera', () => {
    const keys: [dx: number, dy: number, MoveAxes][] = [
      [0, -1, { forward: 1, right: 0 }],
      [1, -1, { forward: 1, right: 1 }],
      [1, 0, { forward: 0, right: 1 }],
      [1, 1, { forward: -1, right: 1 }],
      [0, 1, { forward: -1, right: 0 }],
      [-1, 1, { forward: -1, right: -1 }],
      [-1, 0, { forward: 0, right: -1 }],
      [-1, -1, { forward: 1, right: -1 }],
    ];
    const sent = (yaw: number, axes: MoveAxes) =>
      steerAngleOfHeading(steerHeading(yaw, localSteerAngle(axes)!));
    for (const yaw of [0, 0.7, Math.PI / 2, -2.4])
      for (const [dx, dy, axes] of keys)
        expect(sent(yaw, stickAxes(dx * 40, dy * 40, RADIUS, false)), `${yaw} ${dx} ${dy}`).toBe(
          sent(yaw, axes),
        );
  });

  it('stands in the middle, walks, and runs further out', () => {
    expect(at(0)).toEqual({ forward: 0, right: 0 });
    expect(at(0.13)).toEqual({ forward: 0, right: 0 });
    expect(at(0.15)).toMatchObject({ forward: 1, run: false });
    expect(at(STICK_RUN - 0.01).run).toBe(false);
    expect(at(STICK_RUN + 0.01).run).toBe(true);
    // The thumb may go on over the edge.
    expect(at(3).run).toBe(true);
  });

  it('a thumb on the border does not stumble between walking and running', () => {
    expect(at(STICK_RUN - 0.05, true).run).toBe(true);
    expect(at(STICK_RUN - 0.11, true).run).toBe(false);
  });

  it('a trembling thumb is no new direction', () => {
    expect(stickAxes(60, -0.4, RADIUS, true)).toEqual(stickAxes(60, 0.4, RADIUS, true));
  });
});

describe('TouchStick', () => {
  const PLACE: StickPlace = {
    area: { left: 14, top: 462, right: 327, bottom: 775 },
    radiusPx: RADIUS,
  };

  it('begins only where somebody offers a place', () => {
    const stick = new TouchStick();
    expect(stick.covers(100, 600)).toBe(false);
    let open = true;
    const stop = stick.offer(() => (open ? PLACE : null));
    expect(stick.covers(100, 600)).toBe(true);
    expect(stick.covers(327, 600)).toBe(false);
    open = false;
    expect(stick.covers(100, 600)).toBe(false);
    stick.begin(1, { x: 100, y: 600 });
    expect(stick.held).toBeNull();
    open = true;
    stick.begin(1, { x: 100, y: 600 });
    stick.move(1, 100, 540);
    stop();
    expect(stick.held).toBeNull();
    expect(stick.covers(100, 600)).toBe(false);
  });

  it('follows its own finger until that is lifted or somebody lets go of it', () => {
    const stick = new TouchStick();
    stick.offer(() => PLACE);
    const watcher = vi.fn();
    stick.watch(watcher);
    stick.begin(1, { x: 100, y: 600 });
    stick.move(2, 0, 0);
    expect(watcher).not.toHaveBeenCalled();
    stick.move(1, 160, 600);
    expect(stick.held).toMatchObject({ middle: { x: 100, y: 600 }, dx: 60, dy: 0 });
    expect(stick.axes.run).toBe(true);
    stick.release(2);
    expect(stick.held).not.toBeNull();
    stick.release();
    expect(watcher).toHaveBeenLastCalledWith(null);
    // The finger still lies there: it has to come down anew.
    stick.move(1, 170, 600);
    stick.release(1);
    expect(stick.held).toBeNull();
    expect(watcher).toHaveBeenCalledTimes(2);
  });
});
