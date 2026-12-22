import { parseClientMessage } from '@ronnage/protocol';
import {
  COMBAT_COMMANDS,
  INVENTORY_COMMANDS,
  LOCOMOTION_COMMANDS,
  LOOT_COMMANDS,
  MOVEMENT_COMMANDS,
  SKILLS_COMMANDS,
} from '@ronnage/sim';
import { describe, expect, it } from 'vitest';
import { MESSAGE_COMMANDS, toCommands } from '../src/rooms/commands';

/** Parses a message that must be valid (test helper). */
function valid(type: string, payload: unknown) {
  const parsed = parseClientMessage(type, payload);
  if (!parsed.ok) throw new Error(`invalid test message ${type}`);
  return parsed;
}

describe('client message -> sim commands', () => {
  it('maps set_run to locomotion.set_run (M4.5)', () => {
    expect(MESSAGE_COMMANDS.set_run).toBe(LOCOMOTION_COMMANDS.setRun);
    expect(toCommands(valid('set_run', { run: true }), 7)).toEqual([
      { type: LOCOMOTION_COMMANDS.setRun, actor: 7, payload: { run: true } },
    ]);
  });

  it('maps skill_use 1:1 to skills.use and keeps hotbar_set out of the sim (M7)', () => {
    expect(MESSAGE_COMMANDS.skill_use).toBe(SKILLS_COMMANDS.use);
    expect(
      toCommands(valid('skill_use', { skillId: 'skill.spark_rune', targetId: 9, seq: 4 }), 7),
    ).toEqual([
      {
        type: SKILLS_COMMANDS.use,
        actor: 7,
        payload: { skillId: 'skill.spark_rune', targetId: 9, seq: 4 },
      },
    ]);
    expect(toCommands(valid('skill_use', { skillId: 'skill.iron_skin' }), 7)).toEqual([
      { type: SKILLS_COMMANDS.use, actor: 7, payload: { skillId: 'skill.iron_skin' } },
    ]);
    expect(MESSAGE_COMMANDS.hotbar_set).toBeUndefined();
    expect(toCommands(valid('hotbar_set', { slot: 2, entry: null }), 7)).toEqual([]);
  });

  it('keeps a move_to without run a single command', () => {
    expect(toCommands(valid('move_to', { x: 1, z: 2, seq: 3 }), 7)).toEqual([
      { type: MOVEMENT_COMMANDS.moveTo, actor: 7, payload: { x: 1, z: 2, seq: 3 } },
    ]);
  });

  it('splits move_to with run into set_run then move_to, run stripped from the move payload', () => {
    for (const run of [true, false]) {
      const commands = toCommands(valid('move_to', { x: 1, z: 2, seq: 3, run }), 7);
      expect(commands).toEqual([
        { type: LOCOMOTION_COMMANDS.setRun, actor: 7, payload: { run } },
        { type: MOVEMENT_COMMANDS.moveTo, actor: 7, payload: { x: 1, z: 2, seq: 3 } },
      ]);
      expect(Object.keys(commands[1]!.payload as object)).not.toContain('run');
    }
    expect(toCommands(valid('move_to', { x: 1, z: 2, run: true }), 7)[1]?.payload).toEqual({
      x: 1,
      z: 2,
    });
  });

  it('passes other messages through unchanged and drops types no module handles', () => {
    expect(toCommands(valid('attack', { entityId: 5, seq: 1 }), 7)).toEqual([
      { type: COMBAT_COMMANDS.attack, actor: 7, payload: { entityId: 5, seq: 1 } },
    ]);
    expect(toCommands(valid('chat', { channel: 'say', text: 'ahoj' }), 7)).toEqual([]);
  });

  it('maps the M5 loot and inventory messages with their payloads unchanged', () => {
    const instanceId = '6f1c2a4e-3b5d-4c7e-9f10-2a3b4c5d6e7f';
    const cases: Array<[string, Record<string, unknown>, string]> = [
      ['loot_pickup', { lootId: 12, seq: 4 }, LOOT_COMMANDS.pickup],
      ['loot_pickup', { lootId: 12 }, LOOT_COMMANDS.pickup],
      ['loot_pickup_nearest', { seq: 5 }, LOOT_COMMANDS.pickupNearest],
      ['loot_pickup_nearest', {}, LOOT_COMMANDS.pickupNearest],
      ['item_equip', { instanceId }, INVENTORY_COMMANDS.equip],
      ['item_unequip', { slot: 'right_hand' }, INVENTORY_COMMANDS.unequip],
      ['item_unequip', { slot: 'head', toSlot: 'bag:7' }, INVENTORY_COMMANDS.unequip],
      ['item_move', { from: 'bag:0', to: 'bag:12' }, INVENTORY_COMMANDS.move],
      ['item_destroy', { instanceId }, INVENTORY_COMMANDS.destroy],
      ['item_use', { instanceId }, INVENTORY_COMMANDS.use],
    ];
    for (const [type, payload, command] of cases) {
      expect(MESSAGE_COMMANDS[type as keyof typeof MESSAGE_COMMANDS]).toBe(command);
      expect(toCommands(valid(type, payload), 7)).toEqual([{ type: command, actor: 7, payload }]);
    }
  });

  it('maps set_auto_loot 1:1 to loot.set_auto (M4.10)', () => {
    expect(MESSAGE_COMMANDS.set_auto_loot).toBe(LOOT_COMMANDS.setAuto);
    for (const on of [true, false]) {
      expect(toCommands(valid('set_auto_loot', { on }), 7)).toEqual([
        { type: LOOT_COMMANDS.setAuto, actor: 7, payload: { on } },
      ]);
    }
  });

  it('never maps the system commands of inventory to a client message', () => {
    const mapped = new Set(Object.values(MESSAGE_COMMANDS));
    for (const system of [
      INVENTORY_COMMANDS.grant,
      INVENTORY_COMMANDS.commit,
      INVENTORY_COMMANDS.reload,
    ]) {
      expect(mapped.has(system)).toBe(false);
    }
  });
});
