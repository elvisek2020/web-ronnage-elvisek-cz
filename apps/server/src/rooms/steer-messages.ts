import { STEER_ACK_INTERVAL_TICKS, type SteerAckMessage } from '@ronnage/protocol';
import type { SteerState } from '@ronnage/sim';

/**
 * M4.6 (ADR 0022 §5, docs/milestones/M4.6.md §3.2, §8.2): when the owner of a steering character
 * gets a `steer_ack` and what it carries. Pure; `ZoneRoom.sendSteerAcks` calls it after every step
 * with the sim's `steerStateOf` and keeps the returned summary per binding.
 */

/** What the room last acknowledged to the current client (null = nothing yet, after spawn,
 * takeover and reconnection). */
export interface SteerAckSent {
  readonly seq: number;
  readonly steps: number;
  readonly active: boolean;
}

/**
 * Should the room send a `steer_ack` for `state` after this step, given the last one it sent?
 *
 * - a new intent (`seq` differs, or nothing was sent yet) once it took its first step or is
 *   inactive (a `null` intent, a refused one, or one that ended in its first tick);
 * - every `STEER_ACK_INTERVAL_TICKS` applied steps while the intent is active;
 * - the step in which the acknowledged intent ended (active -> inactive).
 */
export function shouldSendSteerAck(sent: SteerAckSent | null, state: SteerState): boolean {
  if (sent?.seq !== state.seq) return state.steps > 0 || !state.active;
  if (state.active) return sent.active && state.steps - sent.steps >= STEER_ACK_INTERVAL_TICKS;
  return sent.active;
}

/** The summary of a sent ack (stored in `Binding.steerSent`). */
export function steerAckSentOf(state: SteerState): SteerAckSent {
  return { seq: state.seq, steps: state.steps, active: state.active };
}

/**
 * `steer_ack {seq, steps, tick, x, z, active, ended?}` from the sim's steering state and the
 * entity's position after the step `tick`. `ended` only on an inactive intent (and only when the
 * sim recorded a reason); positions are passed through unchanged, so a steering position stays an
 * exact multiple of 1/1024 m.
 */
export function steerAckMessage(
  state: SteerState,
  position: { readonly x: number; readonly z: number },
  tick: number,
): SteerAckMessage {
  const message: SteerAckMessage = {
    seq: state.seq,
    steps: state.steps,
    tick,
    x: position.x,
    z: position.z,
    active: state.active,
  };
  if (!state.active && state.ended !== undefined) message.ended = state.ended;
  return message;
}
