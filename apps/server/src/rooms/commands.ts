import type { ClientMessageType, ParseResult } from '@ronnage/protocol';
import {
  COMBAT_COMMANDS,
  MOVEMENT_COMMANDS,
  VITALS_COMMANDS,
  type Command,
  type EntityId,
} from '@ronnage/sim';

/**
 * Validated client message type -> sim command type (`<module_id>.<snake_case>`). The validated
 * message data is the command payload unchanged (`MoveToPayload`, `StopPayload`, `TargetPayload`,
 * `AttackPayload`, `RespawnPayload`).
 */
export const MESSAGE_COMMANDS: Partial<Record<ClientMessageType, string>> = {
  move_to: MOVEMENT_COMMANDS.moveTo,
  stop: MOVEMENT_COMMANDS.stop,
  target: COMBAT_COMMANDS.target,
  attack: COMBAT_COMMANDS.attack,
  respawn: VITALS_COMMANDS.respawn,
};

type ValidMessage = Extract<ParseResult, { ok: true }>;

/** Turns a validated message into a sim command, or null when no module handles it yet. */
export function toCommand(message: ValidMessage, actor: EntityId | null): Command | null {
  const type = MESSAGE_COMMANDS[message.type];
  return type === undefined ? null : { type, actor, payload: message.data };
}
