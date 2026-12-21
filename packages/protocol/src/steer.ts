/**
 * M4.6 (ADR 0022, docs/milestones/M4.6.md §3): keyboard steering (WASD). Kept in its own file so
 * the parallel milestone M4.7 (chat) edits the message lists without touching this code; the
 * lists in client-messages.ts / server-messages.ts only reference these exports at their end.
 *
 * FINAL CONTRACT (designer). Shapes are frozen; changes go through the integrator.
 */
import { z } from 'zod';

/** Steering angles are 16-bit: 0..65535 maps to 0..2π (one step ≈ 0.0055°). */
export const STEER_ANGLE_STEPS = 65_536;
export const STEER_ANGLE_MAX = STEER_ANGLE_STEPS - 1;

/**
 * The client repeats its current steering intent (same `seq`, same payload) at least this often
 * while a movement key is held; the server stops a character whose intent was not heard for
 * `balance.movement.steer_timeout_s` (600 ms = three heartbeats). Client-side constant.
 */
export const STEER_HEARTBEAT_MS = 200;

/** Per-client rate limit of `steer` (changes, coalesced by the client to <= 15/s, plus heartbeats). */
export const STEER_RATE_LIMIT = 20;

/** Client-chosen request number (shared counter with `move_to` / `stop` / `attack`), wraps at 2^32. */
const SteerSeq = z.number().int().nonnegative().max(0xffff_ffff);

/**
 * C->S `steer {angle, seq, run?}` (M4.6): the direction the player steers the own character with
 * the movement keys, as a world heading quantised to 16 bits in the same convention as
 * `PlayerStateView.heading` (0 = +Z, 16384 = +X; dx = sin, dz = cos), or `null` = all movement keys
 * released (stand). A new `seq` is a new intent (the server restarts its step count); repeating the
 * current `seq` is a heartbeat that only keeps the intent alive. `run` present = set the run intent
 * first (like `move_to.run`, ADR 0016), absent = keep it.
 */
export const SteerMessageSchema = z.strictObject({
  angle: z.number().int().min(0).max(STEER_ANGLE_MAX).nullable(),
  seq: SteerSeq,
  run: z.boolean().optional(),
});
export type SteerMessage = z.output<typeof SteerMessageSchema>;

/**
 * Why the server is not steering the character (only in a `steer_ack` with `active: false`):
 * - `released`: the client sent `angle: null` (keys released);
 * - `expired`: no heartbeat for `balance.movement.steer_timeout_s`;
 * - `immobile`: the character died (or cannot move) while steering;
 * - `superseded`: a planned movement replaced the intent (`move_to`, `stop`, `attack` approach).
 */
export const STEER_END_REASONS = ['released', 'expired', 'immobile', 'superseded'] as const;
export type SteerEndReason = (typeof STEER_END_REASONS)[number];

/**
 * S->C `steer_ack` (owner only, M4.6): the authoritative result of the steering intent `seq` for
 * client-side reconciliation (ADR 0022 §4). Sent after the tick in which a new intent was first
 * applied or ended, and every `STEER_ACK_INTERVAL_TICKS` ticks while it is active.
 */
export interface SteerAckMessage {
  /** `seq` of the steering intent this state belongs to. */
  seq: number;
  /**
   * Sim ticks in which the server applied intent `seq` so far (blocked steps count too); the
   * client compares `x`/`z` with its own prediction after the same number of steps. 0 for a
   * `null` intent or one refused before its first step.
   */
  steps: number;
  /** Sim tick after which `x`/`z` hold. */
  tick: number;
  /**
   * Authoritative position in metres after `steps` steps. While steering it is an exact multiple
   * of 1/1024 m (`STEER_UNITS_PER_M` in @ronnage/shared), so the client restores it bit-exactly.
   */
  x: number;
  z: number;
  /** The server is still steering the character with intent `seq`. */
  active: boolean;
  /** Present when `active` is false. */
  ended?: SteerEndReason;
}

/** Server-side ack cadence while an intent is active (ticks; 2 = 5/s at 10 Hz). */
export const STEER_ACK_INTERVAL_TICKS = 2;
