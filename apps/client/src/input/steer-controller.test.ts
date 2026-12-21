import { STEER_HEARTBEAT_MS } from '@ronnage/protocol';
import { steerAngleOfHeading } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { STEER_CHANGES_PER_SECOND, SteerController, type SteerFrame } from './steer-controller';
import type { MoveAxes } from './steer-keys';

const W: MoveAxes = { forward: 1, right: 0 };
const WD: MoveAxes = { forward: 1, right: 1 };
const D: MoveAxes = { forward: 0, right: 1 };
const NONE: MoveAxes = { forward: 0, right: 0 };
const GAP = Math.ceil(1000 / STEER_CHANGES_PER_SECOND);

function frame(nowMs: number, axes: MoveAxes, extra: Partial<SteerFrame> = {}): SteerFrame {
  return { nowMs, axes, cameraYaw: 0, userRotating: false, run: false, enabled: true, ...extra };
}

/** Steering angle of W seen from camera yaw 0: heading π (towards -Z). */
const ANGLE_W_YAW0 = steerAngleOfHeading(Math.PI);

describe('SteerController changes', () => {
  it('sends a new intent on press and null on release', () => {
    const c = new SteerController();
    expect(c.update(frame(0, NONE))).toBeNull();
    expect(c.update(frame(10, W))).toEqual({ angle: ANGLE_W_YAW0, run: false, heartbeat: false });
    expect(c.steering).toBe(true);
    expect(c.forward).toBe(true);
    expect(c.heading).toBeCloseTo(Math.PI);
    expect(c.update(frame(10 + GAP, NONE))).toEqual({ angle: null, run: false, heartbeat: false });
    expect(c.steering).toBe(false);
    expect(c.heading).toBeNull();
    // Standing: nothing more, no heartbeats.
    expect(c.update(frame(10 + GAP + STEER_HEARTBEAT_MS * 3, NONE))).toBeNull();
  });

  it('coalesces changes to STEER_CHANGES_PER_SECOND, the latest wins', () => {
    const c = new SteerController();
    expect(c.update(frame(0, W))?.angle).toBe(ANGLE_W_YAW0);
    // W+D and then D within the interval: nothing yet.
    expect(c.update(frame(10, WD))).toBeNull();
    expect(c.update(frame(30, D))).toBeNull();
    const late = c.update(frame(GAP, D));
    expect(late).toEqual({
      angle: steerAngleOfHeading(Math.PI - Math.PI / 2),
      run: false,
      heartbeat: false,
    });
  });

  it('a release inside the interval goes out at the next slot', () => {
    const c = new SteerController();
    c.update(frame(0, W));
    expect(c.update(frame(5, NONE))).toBeNull();
    expect(c.update(frame(GAP, NONE))?.angle).toBeNull();
  });

  it('changed and changed back before the slot: nothing to send', () => {
    const c = new SteerController();
    c.update(frame(0, W));
    expect(c.update(frame(5, D))).toBeNull();
    expect(c.update(frame(GAP, W))).toBeNull();
  });

  it('a run change while steering is a new intent; standing it is not', () => {
    const c = new SteerController();
    expect(c.update(frame(0, NONE, { run: true }))).toBeNull();
    expect(c.update(frame(10, W, { run: true }))).toEqual({
      angle: ANGLE_W_YAW0,
      run: true,
      heartbeat: false,
    });
    expect(c.update(frame(10 + GAP, W, { run: false }))).toEqual({
      angle: ANGLE_W_YAW0,
      run: false,
      heartbeat: false,
    });
  });
});

describe('SteerController heartbeats', () => {
  it('repeats the current intent every STEER_HEARTBEAT_MS while steering', () => {
    const c = new SteerController();
    c.update(frame(0, W));
    expect(c.update(frame(STEER_HEARTBEAT_MS - 1, W))).toBeNull();
    expect(c.update(frame(STEER_HEARTBEAT_MS, W))).toEqual({
      angle: ANGLE_W_YAW0,
      run: false,
      heartbeat: true,
    });
    expect(c.update(frame(STEER_HEARTBEAT_MS + 50, W))).toBeNull();
    expect(c.update(frame(STEER_HEARTBEAT_MS * 2, W))?.heartbeat).toBe(true);
  });

  it('a new intent restarts the heartbeat timer', () => {
    const c = new SteerController();
    c.update(frame(0, W));
    c.update(frame(150, D));
    expect(c.update(frame(STEER_HEARTBEAT_MS, D))).toBeNull();
    expect(c.update(frame(150 + STEER_HEARTBEAT_MS, D))?.heartbeat).toBe(true);
  });
});

describe('SteerController yaw latching', () => {
  it('the camera turning on its own never changes the heading', () => {
    const c = new SteerController();
    c.update(frame(0, W, { cameraYaw: 0 }));
    // Camera follow turned the view by 30°: same intent, only heartbeats.
    expect(c.update(frame(STEER_HEARTBEAT_MS, W, { cameraYaw: 0.5 }))?.heartbeat).toBe(true);
    expect(c.heading).toBeCloseTo(Math.PI);
  });

  it('a user rotation re-latches the yaw (new intent)', () => {
    const c = new SteerController();
    c.update(frame(0, W, { cameraYaw: 0 }));
    const send = c.update(frame(GAP, W, { cameraYaw: 0.5, userRotating: true }));
    expect(send).toEqual({
      angle: steerAngleOfHeading(0.5 + Math.PI),
      run: false,
      heartbeat: false,
    });
  });

  it('a change of the held set latches the current yaw', () => {
    const c = new SteerController();
    c.update(frame(0, W, { cameraYaw: 0 }));
    const send = c.update(frame(GAP, WD, { cameraYaw: 1 }));
    expect(send?.angle).toBe(steerAngleOfHeading(1 + Math.PI - Math.PI / 4));
  });
});

describe('SteerController enabled / suppression / restart / reset', () => {
  it('disabled while steering sends one null, then nothing', () => {
    const c = new SteerController();
    c.update(frame(0, W));
    expect(c.update(frame(GAP, W, { enabled: false }))).toEqual({
      angle: null,
      run: false,
      heartbeat: false,
    });
    expect(c.update(frame(GAP + STEER_HEARTBEAT_MS, W, { enabled: false }))).toBeNull();
    expect(c.forward).toBe(false);
    // Enabled again with W still held: a new intent.
    expect(c.update(frame(GAP * 2 + STEER_HEARTBEAT_MS, W))?.angle).toBe(ANGLE_W_YAW0);
  });

  it('suppressed keys count again only after the held set changes', () => {
    const c = new SteerController();
    c.update(frame(0, W));
    c.suppressUntilKeysChange();
    expect(c.steering).toBe(false);
    expect(c.update(frame(GAP, W))).toBeNull();
    expect(c.update(frame(GAP + STEER_HEARTBEAT_MS, W))).toBeNull();
    // Releasing while suppressed: the server already stopped steering, nothing to send.
    expect(c.update(frame(GAP * 3, NONE))).toBeNull();
    expect(c.update(frame(GAP * 5, W))?.angle).toBe(ANGLE_W_YAW0);
  });

  it('suppression ends when another key joins', () => {
    const c = new SteerController();
    c.update(frame(0, W));
    c.suppressUntilKeysChange();
    expect(c.update(frame(GAP, WD))?.heartbeat).toBe(false);
  });

  it('restart forces a new intent with the held keys (after an expired ack)', () => {
    const c = new SteerController();
    c.update(frame(0, W));
    c.restart();
    expect(c.update(frame(GAP, W))).toEqual({
      angle: ANGLE_W_YAW0,
      run: false,
      heartbeat: false,
    });
  });

  it('restart without held keys sends nothing', () => {
    const c = new SteerController();
    c.restart();
    expect(c.update(frame(0, NONE))).toBeNull();
    expect(c.update(frame(GAP, W))?.angle).toBe(ANGLE_W_YAW0);
  });

  it('reset treats keys held across a new self as a new press', () => {
    const c = new SteerController();
    c.update(frame(0, W));
    c.reset();
    expect(c.steering).toBe(false);
    expect(c.update(frame(1, W))).toEqual({ angle: ANGLE_W_YAW0, run: false, heartbeat: false });
  });
});
