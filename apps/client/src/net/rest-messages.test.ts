import { describe, expect, it } from 'vitest';
import { toSitRejected, toSitState } from './rest-messages';

describe('toSitState (M4.8)', () => {
  it('keeps valid messages and drops extra fields', () => {
    expect(toSitState({ sitting: false, regenFactor: 3 })).toEqual({
      sitting: false,
      regenFactor: 3,
    });
    expect(toSitState({ sitting: true, regenFactor: 2.5, reason: 'command', x: 1 })).toEqual({
      sitting: true,
      regenFactor: 2.5,
      reason: 'command',
    });
    for (const reason of ['command', 'action', 'attacked', 'died'] as const) {
      expect(toSitState({ sitting: false, regenFactor: 3, reason })?.reason).toBe(reason);
    }
  });

  it('drops an unknown reason but keeps the state', () => {
    expect(toSitState({ sitting: false, regenFactor: 3, reason: 42 })).toEqual({
      sitting: false,
      regenFactor: 3,
    });
  });

  it('rejects malformed messages', () => {
    for (const bad of [
      null,
      'x',
      [],
      {},
      { sitting: 1, regenFactor: 3 },
      { sitting: true },
      { sitting: true, regenFactor: '3' },
      { sitting: true, regenFactor: Number.NaN },
      { sitting: true, regenFactor: Number.POSITIVE_INFINITY },
      { sitting: true, regenFactor: 0.5 },
      { sitting: true, regenFactor: 11 },
    ]) {
      expect(toSitState(bad)).toBeNull();
    }
  });
});

describe('toSitRejected (M4.8)', () => {
  it('maps known reasons to the protocol text, never the wire text', () => {
    expect(toSitRejected({ reason: 'dead', i18nKey: 'x' })).toEqual({
      reason: 'dead',
      i18nKey: 'error.sit_dead',
    });
    expect(toSitRejected({ reason: 'in_combat' })).toEqual({
      reason: 'in_combat',
      i18nKey: 'error.sit_in_combat',
    });
  });

  it('falls back to invalid for unknown reasons; null for non-objects', () => {
    expect(toSitRejected({ reason: 'toString' })).toEqual({
      reason: 'invalid',
      i18nKey: 'error.invalid_message',
    });
    expect(toSitRejected({})).toEqual({ reason: 'invalid', i18nKey: 'error.invalid_message' });
    expect(toSitRejected(null)).toBeNull();
    expect(toSitRejected(7)).toBeNull();
  });
});
