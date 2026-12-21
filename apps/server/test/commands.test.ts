import { parseClientMessage } from '@ronnage/protocol';
import { COMBAT_COMMANDS, LOCOMOTION_COMMANDS, MOVEMENT_COMMANDS } from '@ronnage/sim';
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
});
