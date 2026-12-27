import { MOVE_REJECT_REASONS, SIT_STAND_FIRST_I18N_KEY } from '@ronnage/protocol';
import { MOVEMENT_COMMANDS, MOVEMENT_ERRORS } from '@ronnage/sim';
import { describe, expect, it } from 'vitest';
import {
  extendedPathMessage,
  isStandFirstRefusal,
  MOVEMENT_INTENT_COMMANDS,
  moveRejectedMessage,
  moveRejectReasonOf,
  PathStartTally,
  pathMessage,
  retimedPathMessage,
  routeEndedMessage,
  seqOf,
} from '../src/rooms/movement-messages';

describe('movement messages', () => {
  it('maps sim movement errors to protocol reasons', () => {
    expect(moveRejectReasonOf(MOVEMENT_ERRORS.invalid_actor)).toBe('invalid');
    expect(moveRejectReasonOf(MOVEMENT_ERRORS.invalid_payload)).toBe('invalid');
    expect(moveRejectReasonOf('not_implemented')).toBe('invalid');
    expect(moveRejectReasonOf('unknown_command')).toBe('invalid');
    for (const reason of [
      'out_of_bounds',
      'blocked',
      'too_far',
      'detour',
      'unreachable',
      'busy',
      'immobile',
    ] as const) {
      expect(moveRejectReasonOf(MOVEMENT_ERRORS[reason])).toBe(reason);
    }
  });

  it('M4.9: maps a held (seated) intent to immobile with the stand-first key', () => {
    expect(moveRejectReasonOf(MOVEMENT_ERRORS.held)).toBe('immobile');
    expect(isStandFirstRefusal(MOVEMENT_ERRORS.held)).toBe(true);
    expect(isStandFirstRefusal(MOVEMENT_ERRORS.immobile)).toBe(false);
    expect(moveRejectedMessage({ x: 1, z: 2, seq: 9 }, MOVEMENT_ERRORS.held)).toEqual({
      seq: 9,
      reason: 'immobile',
      i18nKey: SIT_STAND_FIRST_I18N_KEY,
    });
    // A dead character keeps the M3 text.
    expect(moveRejectedMessage({ seq: 3 }, MOVEMENT_ERRORS.immobile)).toEqual({
      seq: 3,
      reason: 'immobile',
      i18nKey: MOVE_REJECT_REASONS.immobile.i18nKey,
    });
    expect(SIT_STAND_FIRST_I18N_KEY).toBe('error.sit_stand_first');
  });

  it('covers every sim movement error and only protocol reasons', () => {
    for (const error of Object.values(MOVEMENT_ERRORS)) {
      expect(Object.keys(MOVE_REJECT_REASONS)).toContain(moveRejectReasonOf(error));
    }
  });

  it('reads the client seq (0 when absent or unusable)', () => {
    expect(seqOf({ x: 1, z: 2, seq: 17 })).toBe(17);
    expect(seqOf({ x: 1, z: 2 })).toBe(0);
    expect(seqOf({ seq: -1 })).toBe(0);
    expect(seqOf({ seq: 1.5 })).toBe(0);
    expect(seqOf(null)).toBe(0);
    expect(seqOf('7')).toBe(0);
  });

  it('builds move_rejected with the i18n key of the reason', () => {
    expect(moveRejectedMessage({ x: 1, z: 2, seq: 3 }, MOVEMENT_ERRORS.blocked)).toEqual({
      seq: 3,
      reason: 'blocked',
      i18nKey: MOVE_REJECT_REASONS.blocked.i18nKey,
    });
    expect(moveRejectedMessage({}, MOVEMENT_ERRORS.invalid_actor)).toEqual({
      seq: 0,
      reason: 'invalid',
      i18nKey: MOVE_REJECT_REASONS.invalid.i18nKey,
    });
  });

  it('flattens movement.started into a path message', () => {
    expect(
      pathMessage({
        entity: 4,
        seq: 9,
        tick: 120,
        speed: 5,
        searchNodes: 33,
        points: [
          { x: 1, z: 2 },
          { x: 3.5, z: 4 },
          { x: 6, z: 4.25 },
        ],
      }),
    ).toEqual({ seq: 9, tick: 120, speed: 5, points: [1, 2, 3.5, 4, 6, 4.25] });
  });

  it('flattens movement.retimed into a path with retimed: true and no partial (M4.5)', () => {
    expect(
      retimedPathMessage({
        entity: 4,
        seq: 9,
        tick: 130,
        speed: 7,
        points: [
          { x: 2.5, z: 3 },
          { x: 6, z: 4.25 },
        ],
      }),
    ).toEqual({ seq: 9, tick: 130, speed: 7, points: [2.5, 3, 6, 4.25], retimed: true });
  });

  it('M4.15: carries the route of a long walk, marks next legs and explains the end', () => {
    const leg = {
      entity: 4,
      seq: 9,
      tick: 130,
      speed: 9,
      searchNodes: 40,
      points: [
        { x: 1, z: 2 },
        { x: 3, z: 4 },
      ],
      route: { x: 900, z: 800, remainingM: 1200.5 },
    };
    const route = { x: 900, z: 800, remainingM: 1200.5 };
    const wire = { seq: 9, tick: 130, speed: 9, points: [1, 2, 3, 4] };
    expect(pathMessage(leg)).toEqual({ ...wire, route });
    expect(retimedPathMessage(leg)).toEqual({ ...wire, route, retimed: true });
    expect(extendedPathMessage(leg)).toEqual({ ...wire, route, extended: true });
    const { route: _route, ...last } = leg;
    expect(extendedPathMessage(last)).toEqual({ ...wire, extended: true });
    for (const reason of ['combat', 'interrupted'] as const) {
      expect(routeEndedMessage({ entity: 4, seq: 9, reason, x: 1, z: 2, tick: 3 })).toEqual({
        seq: 9,
        reason,
        i18nKey: `notice.route.${reason}`,
      });
    }
    const tally = new PathStartTally();
    tally.started(leg);
    expect(tally.resultOf(4, { x: 900, z: 800, seq: 9 })).toBe('route');
    expect(tally.resultOf(4, { x: 900, z: 800, seq: 9 })).toBe('ok');
  });

  it('passes detour through with its own i18n key (M4.2)', () => {
    expect(moveRejectedMessage({ x: 1, z: 2, seq: 5 }, MOVEMENT_ERRORS.detour)).toEqual({
      seq: 5,
      reason: 'detour',
      i18nKey: MOVE_REJECT_REASONS.detour.i18nKey,
    });
    expect(MOVE_REJECT_REASONS.detour.i18nKey).not.toBe(MOVE_REJECT_REASONS.too_far.i18nKey);
  });

  it('copies partial only when the sim cut the path (otherwise the field is absent)', () => {
    const started = {
      entity: 4,
      seq: 2,
      tick: 7,
      speed: 5,
      searchNodes: 10,
      points: [
        { x: 0, z: 0 },
        { x: 3, z: 4 },
      ],
    };
    expect(pathMessage({ ...started, partial: true })).toEqual({
      seq: 2,
      tick: 7,
      speed: 5,
      points: [0, 0, 3, 4],
      partial: true,
    });
    expect(pathMessage(started)).not.toHaveProperty('partial');
    // P1: a current carries the entity.
    expect(pathMessage({ ...started, ride: true })).toMatchObject({ ride: true });
    expect(pathMessage(started)).not.toHaveProperty('ride');
    expect(pathMessage({ ...started, partial: false })).not.toHaveProperty('partial');
  });

  it('tells partial from ok paths of successful move_to commands by entity and seq', () => {
    const tally = new PathStartTally();
    const base = { tick: 1, speed: 5, searchNodes: 1, points: [{ x: 0, z: 0 }] };
    tally.started({ ...base, entity: 1, seq: 3, partial: true });
    tally.started({ ...base, entity: 2, seq: 3 });
    tally.started({ ...base, entity: 3, seq: 0, partial: true });
    expect(tally.resultOf(1, { x: 1, z: 1, seq: 3 })).toBe('partial');
    // Consumed: a second move_to with the same seq is a normal path.
    expect(tally.resultOf(1, { x: 1, z: 1, seq: 3 })).toBe('ok');
    expect(tally.resultOf(2, { x: 1, z: 1, seq: 3 })).toBe('ok');
    expect(tally.resultOf(1, { x: 1, z: 1, seq: 4 })).toBe('ok');
    // No seq in the payload = seq 0 (as in the sim).
    tally.clear();
    expect(tally.resultOf(3, { x: 1, z: 1 })).toBe('ok');
    tally.started({ ...base, entity: 3, seq: 0, partial: true });
    expect(tally.resultOf(3, { x: 1, z: 1 })).toBe('partial');
  });

  it('reports failures of move_to, stop and (M4.6) steer only', () => {
    expect([...MOVEMENT_INTENT_COMMANDS].sort()).toEqual(
      [MOVEMENT_COMMANDS.moveTo, MOVEMENT_COMMANDS.stop, MOVEMENT_COMMANDS.steer].sort(),
    );
  });
});
