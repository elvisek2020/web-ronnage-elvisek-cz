import { describe, expect, it } from 'vitest';
import {
  CLIENT_MESSAGE_RATE_LIMITS,
  ERROR_CODES,
  STEER_ACK_INTERVAL_TICKS,
  STEER_ANGLE_MAX,
  STEER_END_REASONS,
  STEER_HEARTBEAT_MS,
  parseClientMessage,
  type ServerMessages,
  type SteerAckMessage,
  type WelcomeMessage,
} from './index';

describe('steering protocol (M4.6, v7)', () => {
  it('accepts an angle in 0..65535 or null, a required seq and an optional run flag', () => {
    for (const payload of [
      { angle: 0, seq: 0 },
      { angle: STEER_ANGLE_MAX, seq: 0xffff_ffff },
      { angle: null, seq: 5 },
      { angle: 1234, seq: 5, run: true },
      { angle: null, seq: 5, run: false },
    ]) {
      expect(parseClientMessage('steer', payload).ok).toBe(true);
    }
  });

  it('rejects bad angles, a missing or bad seq, a non-boolean run and extra keys', () => {
    for (const payload of [
      {},
      { angle: 1 },
      { seq: 1 },
      { angle: -1, seq: 1 },
      { angle: 65_536, seq: 1 },
      { angle: 1.5, seq: 1 },
      { angle: '1', seq: 1 },
      { angle: 1, seq: -1 },
      { angle: 1, seq: 2 ** 32 },
      { angle: 1, seq: 1, run: 1 },
      { angle: 1, seq: 1, x: 3 },
    ]) {
      const result = parseClientMessage('steer', payload);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toEqual(ERROR_CODES.invalid_message);
    }
  });

  it('has a rate limit above changes plus heartbeats', () => {
    expect(CLIENT_MESSAGE_RATE_LIMITS.steer).toBe(20);
    expect(1000 / STEER_HEARTBEAT_MS).toBeLessThan(CLIENT_MESSAGE_RATE_LIMITS.steer);
    expect(STEER_ACK_INTERVAL_TICKS).toBeGreaterThanOrEqual(1);
  });

  it('types the S->C additions (compile-time shape guards)', () => {
    const ack: ServerMessages['steer_ack'] = {
      seq: 3,
      steps: 7,
      tick: 120,
      x: 30.5,
      z: 140.25,
      active: false,
      ended: 'expired',
    };
    const welcome: Pick<WelcomeMessage, 'playerSpeedMps' | 'runFactor'> = {
      playerSpeedMps: 5,
      runFactor: 1.4,
    };
    const check: SteerAckMessage = ack;
    expect(STEER_END_REASONS).toContain(check.ended);
    expect(welcome.playerSpeedMps * welcome.runFactor).toBe(7);
  });
});
