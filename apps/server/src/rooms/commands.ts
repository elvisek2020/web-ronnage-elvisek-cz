import type { ClientMessageType, ParseResult } from '@ronnage/protocol';
import {
  COMBAT_COMMANDS,
  LOCOMOTION_COMMANDS,
  MOVEMENT_COMMANDS,
  REST_COMMANDS,
  SKILLS_COMMANDS,
  VITALS_COMMANDS,
  type Command,
  type EntityId,
  type MoveToPayload,
  type SetRunPayload,
  type SteerPayload,
} from '@ronnage/sim';
import { SERVER_FEATURES } from '../features';
import { SOCIAL_MESSAGES } from './zone-social';

/**
 * Validated client message type -> sim command type (`<module_id>.<snake_case>`): the validated message data is the
 * command payload unchanged, except `move_to.run` and `steer.run` (see `toCommands`). These are the ones of the room;
 * a feature brings its own (`ServerFeature.commands`). M4.8 (ADR 0025 §8): the sim's `rest` module stands a seated
 * character up by itself, so no message needs a "stand first" command in front of it.
 */
const ROOM_COMMANDS = {
  move_to: MOVEMENT_COMMANDS.moveTo,
  stop: MOVEMENT_COMMANDS.stop,
  set_run: LOCOMOTION_COMMANDS.setRun,
  target: COMBAT_COMMANDS.target,
  attack: COMBAT_COMMANDS.attack,
  respawn: VITALS_COMMANDS.respawn,
  steer: MOVEMENT_COMMANDS.steer,
  sit: REST_COMMANDS.sit, // M4.8
  skill_use: SKILLS_COMMANDS.use, // M7
} satisfies Partial<Record<ClientMessageType, string>>;

/** Of the room and of every feature. One owner per message: checked at the start (`checkOwners`). */
export const MESSAGE_COMMANDS = SERVER_FEATURES.reduce<Partial<Record<ClientMessageType, string>>>(
  (all, { commands }) => ({ ...all, ...commands }),
  ROOM_COMMANDS,
);

/** Messages the room answers without a feature: its commands, chat and staff, the action bar (ADR 0032). */
export const ROOM_MESSAGES: readonly ClientMessageType[] = [
  ...(Object.keys(ROOM_COMMANDS) as Array<keyof typeof ROOM_COMMANDS>),
  ...SOCIAL_MESSAGES,
  'hotbar_set',
];

type ValidMessage = Extract<ParseResult, { ok: true }>;

/**
 * Turns a validated message into the sim commands it stands for, in enqueue order (empty when its owner
 * answers it without one). M4.5 (M4.5.md §3.1, ADR 0016 §1): a `move_to` carrying `run`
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
