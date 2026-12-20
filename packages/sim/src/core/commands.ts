import type { SimContext } from './context';
import type { EntityId } from './types';

/**
 * Intent from outside the sim (the server turns validated protocol messages into commands).
 * `actor` is the issuing entity, or null for system/admin commands.
 */
export interface Command<P = unknown> {
  readonly type: string;
  readonly actor: EntityId | null;
  readonly payload: P;
}

/** `reason` is a snake_case code; the server maps it to a protocol error/i18n key. */
export type CommandResult = { ok: true } | { ok: false; reason: string };

export interface CommandHandler<P = unknown> {
  /** Unique across all modules, `<module_id>.<snake_case>`. */
  readonly type: string;
  handle(command: Command<P>, ctx: SimContext): CommandResult;
}

export const UNKNOWN_COMMAND = 'unknown_command';
