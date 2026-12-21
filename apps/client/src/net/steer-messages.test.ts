import { describe, expect, it } from 'vitest';
import { toSteerAck } from './steer-messages';

describe('toSteerAck', () => {
  it('accepts a valid ack and drops extra fields', () => {
    expect(
      toSteerAck({ seq: 3, steps: 2, tick: 40, x: 1.5, z: 2.25, active: true, extra: 1 }),
    ).toEqual({ seq: 3, steps: 2, tick: 40, x: 1.5, z: 2.25, active: true });
  });

  it('keeps a known end reason only on an inactive ack', () => {
    expect(
      toSteerAck({ seq: 3, steps: 0, tick: 1, x: 0, z: 0, active: false, ended: 'expired' }),
    ).toMatchObject({ ended: 'expired' });
    expect(
      toSteerAck({ seq: 3, steps: 0, tick: 1, x: 0, z: 0, active: false, ended: 'teleported' }),
    ).not.toHaveProperty('ended');
    expect(
      toSteerAck({ seq: 3, steps: 1, tick: 1, x: 0, z: 0, active: true, ended: 'expired' }),
    ).not.toHaveProperty('ended');
  });

  it('rejects malformed acks', () => {
    for (const bad of [
      null,
      'ack',
      {},
      { seq: -1, steps: 0, tick: 0, x: 0, z: 0, active: true },
      { seq: 1.5, steps: 0, tick: 0, x: 0, z: 0, active: true },
      { seq: 1, steps: 0, tick: 0, x: Number.NaN, z: 0, active: true },
      { seq: 1, steps: 0, tick: 0, x: 0, z: 0, active: 'yes' },
      { seq: 2 ** 32, steps: 0, tick: 0, x: 0, z: 0, active: true },
    ]) {
      expect(toSteerAck(bad)).toBeNull();
    }
  });
});
