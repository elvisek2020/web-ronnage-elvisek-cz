import { NOT_RISEN_I18N_KEY, SIT_STAND_FIRST_I18N_KEY } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  MAX_COMBAT_EVENTS,
  isVitalsMessage,
  toAutoAttack,
  toCombatEvents,
  toCombatRejected,
  toDied,
} from './combat-messages';

describe('toCombatEvents', () => {
  it('keeps valid events and skips malformed ones', () => {
    const message = toCombatEvents({
      tick: 12,
      events: [
        { src: 1, dst: 2, dmg: 7, crit: true, miss: false, killed: false },
        { src: -1, dst: 2, dmg: 7 },
        { src: 1, dst: 2, dmg: Number.NaN },
        'nope',
        { src: 3, dst: 4, dmg: 0, miss: true, killed: 'yes', skill: 'skill.heavy_blow' },
      ],
    });
    expect(message).toEqual({
      tick: 12,
      events: [
        { src: 1, dst: 2, dmg: 7, crit: true, miss: false, killed: false },
        {
          src: 3,
          dst: 4,
          dmg: 0,
          crit: false,
          miss: true,
          killed: false,
          skill: 'skill.heavy_blow',
        },
      ],
    });
  });

  it('rejects messages without an events array and caps the batch', () => {
    expect(toCombatEvents(null)).toBeNull();
    expect(toCombatEvents({ tick: 1 })).toBeNull();
    const many = Array.from({ length: MAX_COMBAT_EVENTS + 10 }, () => ({ src: 1, dst: 2, dmg: 1 }));
    expect(toCombatEvents({ tick: 1, events: many })?.events).toHaveLength(MAX_COMBAT_EVENTS);
  });
});

describe('isVitalsMessage', () => {
  it('accepts finite non-negative numbers only', () => {
    expect(isVitalsMessage({ hp: 10, maxHp: 20, mp: 0, maxMp: 5 })).toBe(true);
    expect(isVitalsMessage({ hp: -1, maxHp: 20, mp: 0, maxMp: 5 })).toBe(false);
    expect(isVitalsMessage({ hp: 1, maxHp: '20', mp: 0, maxMp: 5 })).toBe(false);
    expect(isVitalsMessage(undefined)).toBe(false);
  });
});

describe('toAutoAttack', () => {
  it('parses start and stop with known reasons', () => {
    expect(toAutoAttack({ target: 5 })).toEqual({ target: 5 });
    expect(toAutoAttack({ target: null, reason: 'target_died' })).toEqual({
      target: null,
      reason: 'target_died',
    });
    expect(toAutoAttack({ target: null, reason: 'bogus' })).toEqual({ target: null });
    expect(toAutoAttack({ target: 'x' })).toBeNull();
  });
});

describe('toCombatRejected', () => {
  it('takes the text from the protocol table and falls back to invalid', () => {
    expect(toCombatRejected({ action: 'attack', reason: 'target_dead', i18nKey: 'evil' })).toEqual({
      action: 'attack',
      reason: 'target_dead',
      i18nKey: 'error.target_dead',
    });
    expect(toCombatRejected({ action: 'target', reason: 'whatever' })).toEqual({
      action: 'target',
      reason: 'invalid',
      i18nKey: 'error.invalid_message',
    });
    expect(toCombatRejected({ action: 'dance', reason: 'dead' })).toBeNull();
  });

  it('keeps the words of a creature that is still getting up only on a not_attackable refusal', () => {
    const keyOf = (reason: string, i18nKey: string) =>
      toCombatRejected({ action: 'attack', reason, i18nKey })?.i18nKey;
    expect(keyOf('not_attackable', NOT_RISEN_I18N_KEY)).toBe('error.target_not_risen');
    expect(keyOf('not_attackable', 'evil')).toBe('error.target_not_attackable');
    expect(keyOf('target_dead', NOT_RISEN_I18N_KEY)).toBe('error.target_dead');
  });

  it('keeps the M4.9 stand-first key only on an out_of_range refusal', () => {
    expect(
      toCombatRejected({
        action: 'attack',
        reason: 'out_of_range',
        i18nKey: SIT_STAND_FIRST_I18N_KEY,
      }),
    ).toEqual({ action: 'attack', reason: 'out_of_range', i18nKey: SIT_STAND_FIRST_I18N_KEY });
    expect(toCombatRejected({ action: 'attack', reason: 'out_of_range', i18nKey: 'evil' })).toEqual(
      {
        action: 'attack',
        reason: 'out_of_range',
        i18nKey: 'error.target_out_of_range',
      },
    );
    expect(
      toCombatRejected({ action: 'attack', reason: 'dead', i18nKey: SIT_STAND_FIRST_I18N_KEY }),
    ).toEqual({ action: 'attack', reason: 'dead', i18nKey: 'error.you_are_dead' });
  });
});

describe('toDied', () => {
  it('keeps a valid killer and drops odd fields', () => {
    expect(toDied({ killerId: 9, killerNameKey: 'mob.grey_wolf.name' })).toEqual({
      killerId: 9,
      killerNameKey: 'mob.grey_wolf.name',
    });
    expect(toDied({ killerId: 'x', killerNameKey: '<b>' })).toEqual({ killerId: null });
    expect(toDied({ killerId: null, killerName: 'Bořek' })).toEqual({
      killerId: null,
      killerName: 'Bořek',
    });
    expect(toDied(42)).toBeNull();
  });
});

describe('M7 combat_events fields', () => {
  it('keeps skill, heal and periodic; a heal is never a miss, crit or kill', () => {
    const parsed = toCombatEvents({
      tick: 3,
      events: [
        { src: 1, dst: 2, dmg: 30, crit: true, miss: false, killed: false, skill: 'skill.a' },
        {
          src: 1,
          dst: 1,
          dmg: 12,
          crit: true,
          miss: true,
          killed: true,
          heal: true,
          periodic: true,
        },
        { src: 1, dst: 2, dmg: 4, crit: false, miss: false, killed: false, periodic: 'yes' },
      ],
    });
    expect(parsed?.events).toEqual([
      { src: 1, dst: 2, dmg: 30, crit: true, miss: false, killed: false, skill: 'skill.a' },
      {
        src: 1,
        dst: 1,
        dmg: 12,
        crit: false,
        miss: false,
        killed: false,
        heal: true,
        periodic: true,
      },
      { src: 1, dst: 2, dmg: 4, crit: false, miss: false, killed: false },
    ]);
  });
});
