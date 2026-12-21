import type { ClientMessageType, ParseResult } from '@ronnage/protocol';
import {
  COMBAT_COMMANDS,
  LOCOMOTION_COMMANDS,
  MOVEMENT_COMMANDS,
  VITALS_COMMANDS,
  type Command,
  type EntityId,
  type MoveToPayload,
  type SetRunPayload,
  type SteerPayload,
} from '@ronnage/sim';

/**
 * Validated client message type -> sim command type (`<module_id>.<snake_case>`). The validated
 * message data is the command payload unchanged (`MoveToPayload`, `StopPayload`, `TargetPayload`,
 * `AttackPayload`, `RespawnPayload`, `SetRunPayload`), except `move_to.run` (see `toCommands`).
 */
export const MESSAGE_COMMANDS: Partial<Record<ClientMessageType, string>> = {
  move_to: MOVEMENT_COMMANDS.moveTo,
  stop: MOVEMENT_COMMANDS.stop,
  set_run: LOCOMOTION_COMMANDS.setRun,
  target: COMBAT_COMMANDS.target,
  attack: COMBAT_COMMANDS.attack,
  respawn: VITALS_COMMANDS.respawn,
  steer: MOVEMENT_COMMANDS.steer,
};

type ValidMessage = Extract<ParseResult, { ok: true }>;

/**
 * Turns a validated message into the sim commands it stands for, in enqueue order (empty when no
 * module handles the type yet). M4.5 (M4.5.md §3.1, ADR 0016 §1): a `move_to` carrying `run`
 * becomes `locomotion.set_run {run}` followed by `movement.move_to {x, z, seq}` (the run flag is
 * stripped from the move payload), so the new path is planned at the speed of the click's intent.
 * M4.6 (M4.6.md §8.1, ADR 0022 §2): `steer {angle, seq, run?}` likewise becomes
 * [`locomotion.set_run {run}` when `run` is present] + `movement.steer {angle, seq}`.
 */
export function toCommands(message: ValidMessage, actor: EntityId | null): Command[] {
  if (message.type === 'steer') {
    const { run, angle, seq } = message.data;
    const steer: Command<SteerPayload> = {
      type: MOVEMENT_COMMANDS.steer,
      actor,
      payload: { angle, seq },
    };
    if (run === undefined) return [steer];
    const setRun: Command<SetRunPayload> = {
      type: LOCOMOTION_COMMANDS.setRun,
      actor,
      payload: { run },
    };
    return [setRun, steer];
  }
  if (message.type === 'move_to') {
    const { run, ...move } = message.data;
    const moveTo: Command<MoveToPayload> = { type: MOVEMENT_COMMANDS.moveTo, actor, payload: move };
    if (run === undefined) return [moveTo];
    const setRun: Command<SetRunPayload> = {
      type: LOCOMOTION_COMMANDS.setRun,
      actor,
      payload: { run },
    };
    return [setRun, moveTo];
  }
  const type = MESSAGE_COMMANDS[message.type];
  return type === undefined ? [] : [{ type, actor, payload: message.data }];
}
