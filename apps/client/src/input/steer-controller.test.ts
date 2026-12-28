import { STEER_HEARTBEAT_MS } from '@ronnage/protocol';
import { steerAngleOfHeading } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import {
  STEER_CHANGES_PER_SECOND,
  STICK_REST_MS,
  STICK_TURN,
  SteerController,
  isObeying,
  type SteerFrame,
} from './steer-controller';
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

describe('the stick of a finger (M6.7)', () => {
  const stick = (local: number, run = true): MoveAxes => ({
    forward: Math.cos(local),
    right: Math.sin(local),
    run,
  });

  it('the push says whether to run; letting go gives the setting back', () => {
    const c = new SteerController();
    expect(c.update(frame(0, stick(0, false), { run: true }))).toEqual({
      angle: ANGLE_W_YAW0,
      run: false,
      heartbeat: false,
    });
    expect(c.update(frame(GAP, stick(0, true), { run: false }))?.run).toBe(true);
    expect(c.update(frame(2 * GAP, NONE, { run: false }))).toEqual({
      angle: null,
      run: false,
      heartbeat: false,
    });
  });

  it('a stick that is held still sends heartbeats only', () => {
    const c = new SteerController();
    c.update(frame(0, stick(0.3)));
    expect(c.update(frame(GAP, stick(0.3)))).toBeNull();
    expect(c.update(frame(STEER_HEARTBEAT_MS, stick(0.3)))?.heartbeat).toBe(true);
  });

  it('counts from the camera of now, and the camera does not follow it', () => {
    const c = new SteerController();
    c.update(frame(0, stick(0)));
    expect(c.forward).toBe(false);
    const turned = c.update(frame(GAP, stick(0), { cameraYaw: 0.5 }));
    expect(turned?.angle).toBe(steerAngleOfHeading(0.5 + Math.PI));
  });

  it('after a click it counts again when the thumb means it: turned, back in the middle, or anew', () => {
    const clicked = () => {
      const c = new SteerController();
      c.update(frame(0, stick(Math.PI - 0.1)));
      c.suppressUntilKeysChange();
      // A tremble, and over the seam of the circle.
      expect(c.update(frame(GAP, stick(Math.PI + 0.1)))).toBeNull();
      expect(c.steering).toBe(false);
      return c;
    };
    const turned = stick(Math.PI - 0.11 - STICK_TURN);
    expect(clicked().update(frame(500, turned))?.angle).toBeTypeOf('number');
    const c = clicked();
    expect(c.update(frame(500, NONE))).toBeNull();
    expect(c.update(frame(600, stick(Math.PI)))?.angle).toBeTypeOf('number');
  });

  it('a stick that is still pushed counts again by itself once the order is over', () => {
    const c = new SteerController();
    c.update(frame(0, stick(0)));
    c.suppressUntilKeysChange();
    // The answer of the server is on its way, then the attack runs for a while.
    expect(c.update(frame(100, stick(0)))).toBeNull();
    expect(c.update(frame(50 + STICK_REST_MS, stick(0), { obeying: true }))).toBeNull();
    expect(c.update(frame(9000, stick(0), { obeying: true }))).toBeNull();
    expect(c.update(frame(8999 + STICK_REST_MS, stick(0)))).toBeNull();
    expect(c.update(frame(9000 + STICK_REST_MS, stick(0)))?.angle).toBe(ANGLE_W_YAW0);
    // The next order begins from the start.
    c.suppressUntilKeysChange();
    expect(c.update(frame(20000, stick(0)))).toBeNull();
    expect(c.update(frame(20000 + STICK_REST_MS, stick(0)))?.angle).toBe(ANGLE_W_YAW0);
  });

  it('held keys wait for a change of their own as ever', () => {
    const c = new SteerController();
    c.update(frame(0, W));
    c.suppressUntilKeysChange();
    expect(c.update(frame(100, W))).toBeNull();
    expect(c.update(frame(100 + 10 * STICK_REST_MS, W))).toBeNull();
  });

  it('knows what still runs beside the stick', () => {
    const quiet = {
      questCast: { viewAt: () => null },
      players: new Map([[7, { moving: false }]]),
      selfId: 7,
    };
    const none = { running: false };
    const last = { last: 'attack' };
    const skills = { obeying: () => false };
    expect(isObeying(none, last, skills, quiet, 0)).toBe(false);
    expect(isObeying(none, last, null, quiet, 0)).toBe(false);
    expect(isObeying({ running: true }, last, skills, quiet, 0)).toBe(true);
    expect(isObeying(none, { last: 'travel' }, skills, quiet, 0)).toBe(true);
    expect(isObeying(none, last, { obeying: () => true }, quiet, 0)).toBe(true);
    const questCast = { viewAt: () => ({}) };
    expect(isObeying(none, last, skills, { ...quiet, questCast }, 0)).toBe(true);
    const players = new Map([[7, { moving: true }]]);
    expect(isObeying(none, last, skills, { ...quiet, players }, 0)).toBe(true);
  });

  it('a click while the keys were held does not hold back a stick, nor the other way round', () => {
    const c = new SteerController();
    c.update(frame(0, W));
    c.suppressUntilKeysChange();
    expect(c.update(frame(GAP, stick(0)))?.angle).toBe(ANGLE_W_YAW0);
    c.suppressUntilKeysChange();
    expect(c.update(frame(3 * GAP, W))?.angle).toBe(ANGLE_W_YAW0);
  });
});

describe('PV1: hands off while somebody listens', () => {
  const quiet = () => {
    const silence = { now: false };
    const c = new SteerController(silence);
    c.update(frame(0, WD));
    silence.now = true;
    // The client lets go for the player.
    c.suppressUntilKeysChange();
    return { c, silence };
  };

  it('taking off one key after the other is no step, a new direction is one', () => {
    const { c } = quiet();
    expect(c.update(frame(100, W))).toBeNull();
    expect(c.update(frame(400, NONE))).toBeNull();
    expect(c.update(frame(700, W))?.angle).toBe(ANGLE_W_YAW0);
  });

  it('a key more is one, too, and afterwards everything is as always', () => {
    const { c } = quiet();
    expect(c.update(frame(100, W))).toBeNull();
    expect(c.update(frame(400, WD))).not.toBeNull();
    const later = quiet();
    later.silence.now = false;
    expect(later.c.update(frame(400, W))?.angle).toBe(ANGLE_W_YAW0);
  });

  it('a held stick does not begin to count by itself', () => {
    const silence = { now: true };
    const c = new SteerController(silence);
    const stick: MoveAxes = { forward: 1, right: 0, run: true };
    c.update(frame(0, stick));
    c.suppressUntilKeysChange();
    expect(c.update(frame(100, stick))).toBeNull();
    expect(c.update(frame(100 + 3 * STICK_REST_MS, stick))).toBeNull();
    silence.now = false;
    c.update(frame(110 + 3 * STICK_REST_MS, stick));
    expect(c.update(frame(110 + 5 * STICK_REST_MS, stick))?.angle).toBe(ANGLE_W_YAW0);
  });
});
