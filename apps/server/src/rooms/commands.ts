import type { ClientMessageType, ParseResult } from '@ronnage/protocol';
import type { Command, EntityId } from '@ronnage/sim';

/**
 * Validated client message type -> sim command type (`<module_id>.<snake_case>`).
 * Filled in as sim modules land (M2: `move_to: 'movement.move_to'`); M0 registers no modules.
 */
export const MESSAGE_COMMANDS: Partial<Record<ClientMessageType, string>> = {};

type ValidMessage = Extract<ParseResult, { ok: true }>;

/** Turns a validated message into a sim command, or null when no module handles it yet. */
export function toCommand(message: ValidMessage, actor: EntityId | null): Command | null {
  const type = MESSAGE_COMMANDS[message.type];
  return type === undefined ? null : { type, actor, payload: message.data };
}
