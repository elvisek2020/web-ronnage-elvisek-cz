import {
  AUTO_ATTACK_STOP_REASONS,
  COMBAT_REJECT_REASONS,
  SIT_STAND_FIRST_I18N_KEY,
} from '@ronnage/protocol';
import { COMBAT_COMMANDS, COMBAT_ERRORS, VITALS_COMMANDS, VITALS_ERRORS } from '@ronnage/sim';
import { describe, expect, it } from 'vitest';
import {
  autoAttackStartedMessage,
  autoAttackStoppedMessage,
  COMBAT_INTENT_ACTIONS,
  combatEventKind,
  combatEventOf,
  combatRejectedMessage,
  combatRejectReasonOf,
  isInSight,
  isStandFirstCombatRefusal,
} from '../src/rooms/combat-messages';

const swing = { src: 1, dst: 2, dmg: 7, crit: false, miss: false, killed: false };

describe('combat messages', () => {
  it('finds an entity in an ascending list of what somebody sees', () => {
    const lists = [
      [],
      [4],
      [4, 9],
      [1, 2, 5, 8, 13, 21, 34],
      Array.from({ length: 64 }, (_, i) => i * 3),
    ];
    for (const visible of lists) {
      for (let entity = 0; entity < 200; entity++) {
        expect(isInSight(visible, entity), `${entity} in ${visible.join()}`).toBe(
          visible.includes(entity),
        );
      }
    }
  });

  it('M4.9: maps a held (seated, out of reach) attack to out_of_range with the stand-first key', () => {
    expect(combatRejectReasonOf(COMBAT_ERRORS.held)).toBe('out_of_range');
    expect(isStandFirstCombatRefusal(COMBAT_ERRORS.held)).toBe(true);
    expect(isStandFirstCombatRefusal(COMBAT_ERRORS.out_of_range)).toBe(false);
    expect(combatRejectedMessage('attack', COMBAT_ERRORS.held)).toEqual({
      action: 'attack',
      reason: 'out_of_range',
      i18nKey: SIT_STAND_FIRST_I18N_KEY,
    });
    expect(combatRejectedMessage('attack', COMBAT_ERRORS.out_of_range)).toEqual({
      action: 'attack',
      reason: 'out_of_range',
      i18nKey: COMBAT_REJECT_REASONS.out_of_range.i18nKey,
    });
  });

  it('tells who attacks a creature that is still getting up to wait, as not_attackable', () => {
    expect(combatRejectedMessage('attack', COMBAT_ERRORS.not_risen)).toEqual({
      action: 'attack',
      reason: 'not_attackable',
      i18nKey: 'error.target_not_risen',
    });
    expect(combatRejectedMessage('attack', COMBAT_ERRORS.not_attackable).i18nKey).toBe(
      'error.target_not_attackable',
    );
  });

  it('maps sim combat/vitals errors to protocol reasons', () => {
    expect(combatRejectReasonOf(COMBAT_ERRORS.invalid_actor)).toBe('invalid');
    expect(combatRejectReasonOf(COMBAT_ERRORS.invalid_payload)).toBe('invalid');
    expect(combatRejectReasonOf(VITALS_ERRORS.invalid_actor)).toBe('invalid');
    expect(combatRejectReasonOf('unknown_command')).toBe('invalid');
    for (const reason of [
      'not_found',
      'out_of_range',
      'not_attackable',
      'target_dead',
      'dead',
    ] as const) {
      expect(combatRejectReasonOf(COMBAT_ERRORS[reason])).toBe(reason);
    }
    expect(combatRejectReasonOf(VITALS_ERRORS.not_dead)).toBe('not_dead');
  });

  it('covers every sim error with a protocol reason', () => {
    for (const error of [...Object.values(COMBAT_ERRORS), ...Object.values(VITALS_ERRORS)]) {
      expect(Object.keys(COMBAT_REJECT_REASONS)).toContain(combatRejectReasonOf(error));
    }
  });

  it('builds combat_rejected with the action and the i18n key of the reason', () => {
    expect(combatRejectedMessage('attack', COMBAT_ERRORS.target_dead)).toEqual({
      action: 'attack',
      reason: 'target_dead',
      i18nKey: 'error.target_dead',
    });
    expect(combatRejectedMessage('respawn', VITALS_ERRORS.invalid_payload)).toEqual({
      action: 'respawn',
      reason: 'invalid',
      i18nKey: COMBAT_REJECT_REASONS.invalid.i18nKey,
    });
  });

  it('knows which commands are reported as combat_rejected', () => {
    expect(COMBAT_INTENT_ACTIONS.get(COMBAT_COMMANDS.target)).toBe('target');
    expect(COMBAT_INTENT_ACTIONS.get(COMBAT_COMMANDS.attack)).toBe('attack');
    expect(COMBAT_INTENT_ACTIONS.get(VITALS_COMMANDS.respawn)).toBe('respawn');
    expect(COMBAT_INTENT_ACTIONS.size).toBe(3);
  });

  it('builds auto_attack messages', () => {
    expect(autoAttackStartedMessage({ entity: 1, target: 9 })).toEqual({ target: 9 });
    for (const reason of AUTO_ATTACK_STOP_REASONS) {
      expect(autoAttackStoppedMessage({ entity: 1, target: 9, reason })).toEqual({
        target: null,
        reason,
      });
    }
  });

  it('copies swings into combat_events entries and classifies them', () => {
    expect(combatEventOf({ ...swing, killed: true })).toEqual({ ...swing, killed: true });
    expect(combatEventKind(swing)).toBe('hit');
    expect(combatEventKind({ ...swing, crit: true })).toBe('crit');
    expect(combatEventKind({ ...swing, dmg: 0, miss: true })).toBe('miss');
  });
});
