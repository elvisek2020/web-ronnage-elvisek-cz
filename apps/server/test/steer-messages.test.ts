import { parseClientMessage, STEER_ACK_INTERVAL_TICKS } from '@ronnage/protocol';
import { LOCOMOTION_COMMANDS, MOVEMENT_COMMANDS, type SteerState } from '@ronnage/sim';
import { describe, expect, it } from 'vitest';
import { MESSAGE_COMMANDS, toCommands } from '../src/rooms/commands';
import { MOVEMENT_INTENT_COMMANDS, moveRejectedMessage } from '../src/rooms/movement-messages';
import {
  shouldSendSteerAck,
  type SteerAckSent,
  steerAckMessage,
  steerAckSentOf,
} from '../src/rooms/steer-messages';

/** M4.6 (M4.6.md §8.1–§8.3): steer -> commands, ack cadence and payload, rejections. */

function valid(type: string, payload: unknown) {
  const parsed = parseClientMessage(type, payload);
  if (!parsed.ok) throw new Error(`invalid test message ${type}`);
  return parsed;
}

function state(overrides: Partial<SteerState> = {}): SteerState {
  return {
    seq: 5,
    angle: 16_384,
    active: true,
    steps: 1,
    moved: true,
    speed: 5,
    tick: 10,
    ...overrides,
  };
}

const sent = (seq: number, steps: number, active: boolean): SteerAckSent => ({
  seq,
  steps,
  active,
});

describe('steer -> sim commands (M4.6 §8.1)', () => {
  it('maps steer to movement.steer without run', () => {
    expect(MESSAGE_COMMANDS.steer).toBe(MOVEMENT_COMMANDS.steer);
    expect(toCommands(valid('steer', { angle: 49_152, seq: 3 }), 7)).toEqual([
      { type: MOVEMENT_COMMANDS.steer, actor: 7, payload: { angle: 49_152, seq: 3 } },
    ]);
    expect(toCommands(valid('steer', { angle: null, seq: 4 }), 7)).toEqual([
      { type: MOVEMENT_COMMANDS.steer, actor: 7, payload: { angle: null, seq: 4 } },
    ]);
  });

  it('puts set_run first when run is present and strips it from the steer payload', () => {
    for (const run of [true, false]) {
      const commands = toCommands(valid('steer', { angle: 0, seq: 9, run }), 7);
      expect(commands).toEqual([
        { type: LOCOMOTION_COMMANDS.setRun, actor: 7, payload: { run } },
        { type: MOVEMENT_COMMANDS.steer, actor: 7, payload: { angle: 0, seq: 9 } },
      ]);
      expect(Object.keys(commands[1]!.payload as object)).not.toContain('run');
    }
  });

  it('reports refused steer commands as move_rejected (immobile passes, the rest is invalid)', () => {
    expect(MOVEMENT_INTENT_COMMANDS.has(MOVEMENT_COMMANDS.steer)).toBe(true);
    expect(moveRejectedMessage({ angle: 1, seq: 12 }, 'immobile')).toMatchObject({
      seq: 12,
      reason: 'immobile',
    });
    for (const reason of ['invalid_actor', 'invalid_payload', 'not_implemented']) {
      expect(moveRejectedMessage({ angle: 1, seq: 12 }, reason).reason).toBe('invalid');
    }
  });
});

describe('shouldSendSteerAck (M4.6 §8.2)', () => {
  it('acks a new intent after its first step', () => {
    expect(shouldSendSteerAck(null, state({ steps: 1 }))).toBe(true);
    expect(shouldSendSteerAck(sent(4, 7, true), state({ seq: 5, steps: 1 }))).toBe(true);
  });

  it('waits for the first step of an active new intent', () => {
    expect(shouldSendSteerAck(null, state({ steps: 0 }))).toBe(false);
    expect(shouldSendSteerAck(sent(4, 3, false), state({ steps: 0 }))).toBe(false);
  });

  it('acks a new inactive intent at once (null, refused or ended in its first tick)', () => {
    const released = state({ angle: null, active: false, steps: 0, ended: 'released' });
    expect(shouldSendSteerAck(sent(4, 3, true), released)).toBe(true);
    const refused = state({ active: false, steps: 0, ended: 'immobile' });
    expect(shouldSendSteerAck(null, refused)).toBe(true);
  });

  it(`acks every ${STEER_ACK_INTERVAL_TICKS} steps while the intent is active`, () => {
    expect(shouldSendSteerAck(sent(5, 1, true), state({ steps: 2 }))).toBe(false);
    expect(shouldSendSteerAck(sent(5, 1, true), state({ steps: 3 }))).toBe(true);
    expect(shouldSendSteerAck(sent(5, 3, true), state({ steps: 3 }))).toBe(false);
    // A missed tick (the step count jumped) still acks.
    expect(shouldSendSteerAck(sent(5, 3, true), state({ steps: 8 }))).toBe(true);
  });

  it('acks the step in which the acknowledged intent ended, then nothing more', () => {
    const ended = state({ active: false, steps: 4, ended: 'expired' });
    expect(shouldSendSteerAck(sent(5, 3, true), ended)).toBe(true);
    expect(shouldSendSteerAck(sent(5, 4, false), ended)).toBe(false);
    // A heartbeat of an ended intent never revives it, so nothing changes afterwards.
    expect(shouldSendSteerAck(steerAckSentOf(ended), ended)).toBe(false);
  });
});

describe('steerAckMessage (M4.6 §3.2)', () => {
  it('builds the active ack without ended and keeps the exact 1/1024 m position', () => {
    const x = 59_904 / 1024;
    const z = 143_360 / 1024;
    const message = steerAckMessage(state({ steps: 3 }), { x, z }, 42);
    expect(message).toEqual({ seq: 5, steps: 3, tick: 42, x, z, active: true });
    expect(message.x * 1024).toBe(59_904);
    expect('ended' in message).toBe(false);
  });

  it('adds ended to an inactive ack', () => {
    const message = steerAckMessage(
      state({ active: false, steps: 6, ended: 'superseded' }),
      { x: 1, z: 2 },
      50,
    );
    expect(message).toEqual({
      seq: 5,
      steps: 6,
      tick: 50,
      x: 1,
      z: 2,
      active: false,
      ended: 'superseded',
    });
  });

  it('summarises the sent ack', () => {
    expect(steerAckSentOf(state({ steps: 4 }))).toEqual({ seq: 5, steps: 4, active: true });
  });
});
