/**
 * R2.1 (docs/milestones/R2.md §2, §5): attacks announced on the ground and the shield. Additive to protocol 11.
 *
 * Sent by the server feature `fights`, read by the client feature of the same name.
 */

/**
 * Metres, seen from the origin `x, z` of the mark: `circle` around it, `cone` (`deg` = whole opening) and `line` (`len`
 * forward, `w` across) along `heading`, `ring` between `inner` and `r`. Equal to `MarkShape` of @ronnage/content-schema.
 * R2.4: a ring may reach over a whole arena; whoever wants to live runs into its middle. V1: a `flood` hits everybody within `r` who stands on
 * no crust; as a warning it creeps in from its edge.
 */
export type GroundMarkShape =
  | { kind: 'circle'; r: number }
  | { kind: 'cone'; r: number; deg: number }
  | { kind: 'line'; len: number; w: number }
  | { kind: 'ring'; inner: number; r: number }
  | { kind: 'flood'; r: number };

/** Who laid a mark: it hits the other side only. */
export type GroundMarkSide = 'mob' | 'player';

/**
 * S->C `ground_mark`: a shape lies on the ground and never moves. To everybody whose AOI holds its origin: when it
 * begins, when they come into sight of it, and after every `self`. The same `id` again = the same mark.
 *
 * Three kinds: a **warning** (hits once when `remainingMs` is over), a **trap** (`armedInMs`: harmless that long, then
 * whoever enters sets it off) and a **burning patch** (`hazard`: hurts all the time, `remainingMs` = until it is gone).
 * The client only draws; who is hit comes in `combat_events`.
 *
 * V1 adds a fourth: a **crust** (`crust`), the only one that is safe ground. The glow of a flood is a burning patch with the shape `flood`.
 */
export interface GroundMarkMessage {
  /** Unique in this room. */
  id: number;
  /** Entity that laid it; it may be dead or out of sight. */
  source: number;
  skillId: string;
  side: GroundMarkSide;
  shape: GroundMarkShape;
  x: number;
  z: number;
  /** Radians, 0 = +Z, π/2 = +X. */
  heading: number;
  /** From the moment of sending. */
  remainingMs: number;
  /** Whole length, for the filling. */
  totalMs: number;
  /** Trap: ms until it is armed (0 = it is). */
  armedInMs?: number;
  /** Burning patch: id of the hazard (hazards.ts). */
  hazard?: string;
  /**
   * R2.2: it struck when its warning `landed` and strikes again: `left` more times, first in `nextInMs`, then every `everyMs`.
   * A mark of its own that follows the warning, as a burning patch does; `remainingMs` = until the last strike.
   */
  pulses?: { left: number; everyMs: number; nextInMs: number };
  /**
   * V1: a crust (`shape` is a circle, `side` that of the blow): nobody burns on it and no flood hits there. It never hits anybody and never
   * comes with `hazard`, `armedInMs` or `pulses`. `remainingMs` = until it is gone, as far as the server knows now.
   */
  crust?: GroundCrust;
}

/** V1: told again (the same `id`) whenever one of these or `remainingMs` changes otherwise than by time, and after every `self`. */
export interface GroundCrust {
  /**
   * It carries somebody through a flood and melts: so much of the glow it still takes (ms). Then `remainingMs` says the same, or less when the
   * flood falls sooner, and `totalMs` is all it could carry: the share for the cracks. Absent = nobody has used it, it holds.
   */
  carriesMs?: number;
  /** A clod: it fell for the flood that is announced and is gone with it. Absent = a blow left it. */
  clod?: true;
}

/**
 * Why a mark is gone: `landed` = it hit whoever stood in it (or nobody), `cancelled` = the cast was broken or its owner
 * died, `over` = a trap nobody entered, a patch that burned out or the last strike of one with `pulses`. V1, of a crust: `over` = it melted or
 * crumbled, `cancelled` = it was struck again and broke, or the fight is over.
 */
export const GROUND_MARK_RESULTS = ['landed', 'cancelled', 'over'] as const;
export type GroundMarkResult = (typeof GROUND_MARK_RESULTS)[number];

/** S->C `ground_mark_end`, to whoever got the `ground_mark` and still sees its place. */
export interface GroundMarkEndMessage {
  id: number;
  result: GroundMarkResult;
}

/**
 * S->C `shield_state` (owner only): on every change and after every `self` while there is one. The bar of the health
 * stays as `vitals` say, the shield lies on top of it.
 */
export interface ShieldStateMessage {
  /** Damage it still takes, 0 = none. */
  shield: number;
  /** Until it is gone by itself (ms), 0 without one. */
  remainingMs: number;
}

/**
 * R2.2, S->C `blinked`: a character is suddenly somewhere else because of its own skill (`blink`); never for a trip, a revival
 * or staff. To everybody whose AOI holds it, the owner included, in the step in which the state says the new place. Without it
 * the client would let the figure slide there.
 */
export interface BlinkedMessage {
  entity: number;
  skillId: string;
  /** Where it stood, and where it stands now. */
  from: { x: number; z: number };
  to: { x: number; z: number };
}

/** Extended by `ServerMessages` (server-messages.ts). */
export interface FightServerMessages {
  blinked: BlinkedMessage;
  ground_mark: GroundMarkMessage;
  ground_mark_end: GroundMarkEndMessage;
  shield_state: ShieldStateMessage;
}
