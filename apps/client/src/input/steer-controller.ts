/**
 * M4.6 (docs/milestones/M4.6.md §7.4, ADR 0022 §2/§7): decides which `steer` messages the client
 * sends for the held movement keys. Pure (no DOM, no clocks: time comes in every frame), so the
 * rules are unit-tested; `app.ts` polls `update` every frame and at once when the held set changes.
 *
 * Rules:
 * - the camera yaw is **latched** when the set of held directions changes and while the player
 *   turns the camera (drag, Q/E); the camera's own follow rotation never changes the heading
 *   (otherwise a strafe with auto-follow would walk in circles);
 * - `angle = steerAngleOfHeading(heading)`; a change (another angle, a release = `null`, or another
 *   run flag while steering) goes out at most `STEER_CHANGES_PER_SECOND` times a second, the latest
 *   wins (a quick W → W+D sends only the diagonal);
 * - while the last sent intent has an angle, a heartbeat repeats it every `STEER_HEARTBEAT_MS`
 *   (same `seq`, same payload; the app keeps the `seq`);
 * - `enabled` false (not in the world, dead, menu or overlay, no `self`, not connected) behaves like
 *   released keys: one `null` if steering, then nothing;
 * - after a click, stop or attack the keys are ignored until the held set changes
 *   (`suppressUntilKeysChange`): holding W while clicking lets the click win;
 * - `restart` forces a new intent on the next update (the server ended the held intent, e.g. it
 *   expired after a hidden tab or a lag spike);
 * - M6.7: the stick of a finger (`axes.run` is there) is never quite still. Its direction always counts from the camera of
 *   now, the camera does not follow it (the other hand turns it), and after a click it counts again once it is let go,
 *   back in its middle or turned by `STICK_TURN`, or once what the click ordered is over (`obeying`, `STICK_REST_MS`): the
 *   creature is dead, the drop is taken, and the thumb still pushes;
 * - PV1: in a silence (`hands-off.ts`) lifting one of the held keys does not make the others count again: only a new direction does, and time makes
 *   no stick count.
 */
import { steerAngleOfHeading } from '@ronnage/shared';
import { STEER_HEARTBEAT_MS } from '@ronnage/protocol';
import { handsOff, type HandsOff } from './hands-off';
import {
  NO_MOVE_AXES,
  axesKey,
  hasForward,
  localSteerAngle,
  steerHeading,
  type MoveAxes,
} from './steer-keys';

/** Client cap of steering changes (heartbeats excluded); the server allows 20 `steer`/s. */
export const STEER_CHANGES_PER_SECOND = 15;
const CHANGE_INTERVAL_MS = 1000 / STEER_CHANGES_PER_SECOND;
/** A thumb that turns the stick by so much (radians) means it; less is a tremble. */
export const STICK_TURN = Math.PI / 6;
/** So long (ms) nothing ordered may run before a held stick counts again: an order needs its answer of the server first. */
export const STICK_REST_MS = 600;

/** What the controller reads every frame. */
export interface SteerFrame {
  /** `performance.now()` (any monotonic ms clock). */
  nowMs: number;
  /** Held movement keys (`WorldInput.moveAxes()`). */
  axes: MoveAxes;
  /** `CameraRig.currentYaw` (radians). */
  cameraYaw: number;
  /** The player turns the camera now (`WorldInput.cameraRotating()`). */
  userRotating: boolean;
  /** Effective run state (ADR 0016: always-run XOR held run key). */
  run: boolean;
  /** Steering is possible (in the world, alive, connected, no menu/overlay, own entity known). */
  enabled: boolean;
  /** An order of the player still runs: an attack, a skill, a walk of the server (`isObeying`). Asked for the stick only. */
  obeying?: boolean;
}

/** A message to send now. `heartbeat` = repeat the current `seq`, else a new intent (new `seq`). */
export interface SteerSend {
  angle: number | null;
  run: boolean;
  heartbeat: boolean;
}

/** Between two directions of the stick, 0 without both. */
const turned = (a: number | null, b: number | null): number =>
  a === null || b === null ? 0 : Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** Nothing is held in `now` that was not held in `before`. */
const onlyLifted = (now: MoveAxes, before: MoveAxes): boolean =>
  (now.forward === 0 || now.forward === before.forward) &&
  (now.right === 0 || now.right === before.right);

export class SteerController {
  constructor(private readonly silence: HandsOff = handsOff) {}

  /** Held direction set of the previous update (`axesKey`). */
  private heldKey = axesKey(NO_MOVE_AXES);
  private heldAxes: MoveAxes = NO_MOVE_AXES;
  private latchedYaw = 0;
  /** Last sent intent (angle null = standing / not steering, as far as the server knows). */
  private sentAngle: number | null = null;
  private sentRun = false;
  private sentHeading: number | null = null;
  private lastChangeMs = Number.NEGATIVE_INFINITY;
  private lastSendMs = Number.NEGATIVE_INFINITY;
  private suppressed = false;
  private forceNew = false;
  private forwardHeld = false;
  /** Local angle of the stick in the previous update, and when the keys were suppressed. */
  private stickAngle: number | null = null;
  private suppressedAngle: number | null = null;
  /** The last moment an order ran while the stick was suppressed, null = not looked yet. */
  private obeyedAtMs: number | null = null;

  /** Heading (radians) of the last sent intent with an angle, null while standing. */
  get heading(): number | null {
    return this.sentHeading;
  }

  /** The currently held keys have a forward component (camera follow, §7.6). */
  get forward(): boolean {
    return this.forwardHeld;
  }

  /** The last sent intent has an angle (the server is told to steer the character). */
  get steering(): boolean {
    return this.sentAngle !== null;
  }

  update(frame: SteerFrame): SteerSend | null {
    const axes = frame.enabled ? frame.axes : NO_MOVE_AXES;
    const local = localSteerAngle(axes);
    const stick = axes.run !== undefined;
    const key = stick ? 'stick' : axesKey(axes);
    if (key !== this.heldKey) {
      this.heldKey = key;
      this.latchedYaw = frame.cameraYaw;
      const isQuiet = this.silence.now && !stick && onlyLifted(axes, this.heldAxes);
      if (!isQuiet) this.suppressed = false;
      this.heldAxes = axes;
    } else if (frame.userRotating || stick) {
      this.latchedYaw = frame.cameraYaw;
    }
    this.stickAngle = stick ? local : null;
    if (turned(this.stickAngle, this.suppressedAngle) >= STICK_TURN) this.suppressed = false;
    if (this.suppressed && stick && !this.silence.now) {
      if (frame.obeying || this.obeyedAtMs === null) this.obeyedAtMs = frame.nowMs;
      else if (frame.nowMs - this.obeyedAtMs >= STICK_REST_MS) this.suppressed = false;
    }
    this.forwardHeld = !this.suppressed && !stick && hasForward(axes);
    if (this.suppressed) return null;

    const heading = local === null ? null : steerHeading(this.latchedYaw, local);
    const angle = heading === null ? null : steerAngleOfHeading(heading);
    const run = axes.run ?? frame.run;
    const changed =
      this.forceNew || angle !== this.sentAngle || (angle !== null && run !== this.sentRun);
    // Nothing to tell when standing and the run flag alone changed (`set_run` covers that).
    if (this.forceNew && angle === null) this.forceNew = false;

    if (changed && (angle !== null || this.sentAngle !== null)) {
      if (frame.nowMs - this.lastChangeMs < CHANGE_INTERVAL_MS) return null;
      this.forceNew = false;
      this.lastChangeMs = frame.nowMs;
      this.lastSendMs = frame.nowMs;
      this.sentAngle = angle;
      this.sentRun = run;
      this.sentHeading = heading;
      return { angle, run, heartbeat: false };
    }
    if (this.sentAngle !== null && frame.nowMs - this.lastSendMs >= STEER_HEARTBEAT_MS) {
      this.lastSendMs = frame.nowMs;
      return { angle: this.sentAngle, run: this.sentRun, heartbeat: true };
    }
    return null;
  }

  /**
   * A click, stop or attack takes over: the server supersedes the steering, the keys count again
   * only after the held set changes. The app releases the steering first while `steering`.
   */
  suppressUntilKeysChange(): void {
    this.suppressed = true;
    this.suppressedAngle = this.stickAngle;
    this.obeyedAtMs = null;
    this.forceNew = false;
    this.forwardHeld = false;
    this.markStanding();
  }

  /** The server ended the held intent (`expired`): send a new one on the next update. */
  restart(): void {
    this.forceNew = true;
    this.markStanding();
  }

  /**
   * M7 (docs/milestones/M7.md §9.10): a root ended the held intent (`immobile`) and is gone now:
   * the keys count again at once (a new intent on the next update while they are still held).
   */
  resume(): void {
    this.suppressed = false;
    this.restart();
  }

  /** New room, new `self`, leaving the world: forget everything (held keys count as new). */
  reset(): void {
    this.heldKey = axesKey(NO_MOVE_AXES);
    this.latchedYaw = 0;
    this.sentRun = false;
    this.lastChangeMs = Number.NEGATIVE_INFINITY;
    this.lastSendMs = Number.NEGATIVE_INFINITY;
    this.suppressed = false;
    this.forceNew = false;
    this.forwardHeld = false;
    this.markStanding();
  }

  private markStanding(): void {
    this.sentAngle = null;
    this.sentHeading = null;
  }
}

/** What `isObeying` reads of the world the player is in. */
export interface ObeyingWorld {
  readonly questCast: { viewAt(nowMs: number): unknown };
  readonly players: ReadonlyMap<number, { readonly moving: boolean }>;
  readonly selfId: number | null;
}

/**
 * Something the player ordered beside the stick still runs, or a root holds the character. A journey by a waystone counts
 * until his next order: nobody wants to break it off by a thumb that only rests.
 */
export function isObeying(
  attack: { readonly running: boolean },
  intents: { readonly last: string | null },
  skills: { obeying(nowMs: number): boolean } | null | undefined,
  { questCast, players, selfId }: ObeyingWorld,
  nowMs: number,
): boolean {
  return (
    attack.running ||
    intents.last === 'travel' ||
    skills?.obeying(nowMs) === true ||
    questCast.viewAt(nowMs) !== null ||
    players.get(selfId ?? 0)?.moving === true
  );
}
