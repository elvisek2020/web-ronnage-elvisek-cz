import type { ClientMessageType, ParseResult } from '@ronnage/protocol';
import {
  COMBAT_COMMANDS,
  INVENTORY_COMMANDS,
  LOCOMOTION_COMMANDS,
  LOOT_COMMANDS,
  MOVEMENT_COMMANDS,
  NPC_COMMANDS,
  QUESTS_COMMANDS,
  REST_COMMANDS,
  SHOP_COMMANDS,
  SKILLS_COMMANDS,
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
 * `AttackPayload`, `RespawnPayload`, `SetRunPayload`, `SitPayload`; M5: `PickupPayload`,
 * `PickupNearestPayload`, `EquipPayload`, `UnequipPayload`, `MovePayload`, `DestroyPayload`,
 * `UsePayload`), except `move_to.run` (see `toCommands`). M4.8 (M4.8.md §8.1, ADR 0025 §8): `sit`
 * is mapped 1:1; the sim's `rest` module stands a seated character up by itself (own path,
 * steering, attack, hit taken, death), so no message needs a "stand first" command in front of it.
 * M7 (M7.md §8.1, ADR 0031): `skill_use` is mapped 1:1 to `skills.use` (`UseSkillPayload`);
 * `hotbar_set` is not a sim command (the room's hotbar service handles it, ADR 0032), so it has no
 * entry here. M4.10: `set_auto_loot {on}` is mapped 1:1 to `loot.set_auto` (`SetAutoLootPayload`).
 */
export const MESSAGE_COMMANDS: Partial<Record<ClientMessageType, string>> = {
  move_to: MOVEMENT_COMMANDS.moveTo,
  stop: MOVEMENT_COMMANDS.stop,
  set_run: LOCOMOTION_COMMANDS.setRun,
  target: COMBAT_COMMANDS.target,
  attack: COMBAT_COMMANDS.attack,
  respawn: VITALS_COMMANDS.respawn,
  steer: MOVEMENT_COMMANDS.steer,
  sit: REST_COMMANDS.sit, // M4.8
  // M5 (docs/milestones/M5.md §3.2): loot pickups and inventory actions.
  loot_pickup: LOOT_COMMANDS.pickup,
  loot_pickup_nearest: LOOT_COMMANDS.pickupNearest,
  item_equip: INVENTORY_COMMANDS.equip,
  item_unequip: INVENTORY_COMMANDS.unequip,
  item_move: INVENTORY_COMMANDS.move,
  item_destroy: INVENTORY_COMMANDS.destroy,
  item_use: INVENTORY_COMMANDS.use,
  skill_use: SKILLS_COMMANDS.use, // M7
  // M4.10 (docs/milestones/M4.10.md §3.1, ADR 0035): automatic loot pickup preference.
  set_auto_loot: LOOT_COMMANDS.setAuto,
  // M6 (docs/milestones/M6.md §8.2): dialogue and trades; answers: zone-npc.ts.
  npc_interact: NPC_COMMANDS.interact,
  npc_choose: NPC_COMMANDS.choose,
  npc_close: NPC_COMMANDS.close,
  shop_buy: SHOP_COMMANDS.buy,
  shop_sell: SHOP_COMMANDS.sell,
  shop_buyback: SHOP_COMMANDS.buyback,
  // M6.1 (docs/milestones/M6.1.md §8): quests; answers: zone-quests.ts.
  quest_accept: QUESTS_COMMANDS.accept,
  quest_turn_in: QUESTS_COMMANDS.turnIn,
  quest_abandon: QUESTS_COMMANDS.abandon,
  quest_use: QUESTS_COMMANDS.use,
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
