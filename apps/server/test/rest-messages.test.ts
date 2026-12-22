import { parseClientMessage, SIT_REJECT_REASONS } from '@ronnage/protocol';
import { REST_COMMANDS, REST_ERRORS } from '@ronnage/sim';
import { describe, expect, it } from 'vitest';
import { MESSAGE_COMMANDS, toCommands } from '../src/rooms/commands';
import {
  shouldSendSitState,
  sitRejectedMessage,
  sitRejectReasonOf,
  sitStateMessage,
} from '../src/rooms/rest-messages';

/** M4.8 (M4.8.md §8.1–§8.3): sit -> command, sit_state cadence and payload, rejections. */

describe('sit -> sim command (M4.8)', () => {
  it('maps sit to rest.sit with the message data as the payload, nothing else', () => {
    expect(MESSAGE_COMMANDS.sit).toBe(REST_COMMANDS.sit);
    for (const sit of [true, false]) {
      const parsed = parseClientMessage('sit', { sit });
      if (!parsed.ok) throw new Error('invalid test message');
      expect(toCommands(parsed, 7)).toEqual([
        { type: REST_COMMANDS.sit, actor: 7, payload: { sit } },
      ]);
    }
  });
});

describe('sit_state (M4.8)', () => {
  it('carries the regen factor always and the reason only when given', () => {
    expect(sitStateMessage(false, 3)).toEqual({ sitting: false, regenFactor: 3 });
    expect(sitStateMessage(false, 3)).not.toHaveProperty('reason');
    expect(sitStateMessage(true, 3, 'command')).toEqual({
      sitting: true,
      regenFactor: 3,
      reason: 'command',
    });
    expect(sitStateMessage(false, 2.5, 'attacked')).toEqual({
      sitting: false,
      regenFactor: 2.5,
      reason: 'attacked',
    });
  });

  it('is sent first (nothing sent yet) and then only when the seated state changed', () => {
    expect(shouldSendSitState(null, false)).toBe(true);
    expect(shouldSendSitState(null, true)).toBe(true);
    const standing = sitStateMessage(false, 3);
    const seated = sitStateMessage(true, 3, 'command');
    expect(shouldSendSitState(standing, false)).toBe(false);
    expect(shouldSendSitState(standing, true)).toBe(true);
    expect(shouldSendSitState(seated, true)).toBe(false);
    expect(shouldSendSitState(seated, false)).toBe(true);
  });
});

describe('sit_rejected (M4.8)', () => {
  it('maps dead and in_combat and everything else to invalid, with the protocol i18n key', () => {
    expect(sitRejectedMessage(REST_ERRORS.dead)).toEqual({
      reason: 'dead',
      i18nKey: 'error.sit_dead',
    });
    expect(sitRejectedMessage(REST_ERRORS.in_combat)).toEqual({
      reason: 'in_combat',
      i18nKey: 'error.sit_in_combat',
    });
    for (const reason of [
      REST_ERRORS.invalid_actor,
      REST_ERRORS.invalid_payload,
      'not_implemented',
      'unknown_command',
      '',
    ]) {
      expect(sitRejectReasonOf(reason)).toBe('invalid');
      expect(sitRejectedMessage(reason)).toEqual({
        reason: 'invalid',
        i18nKey: SIT_REJECT_REASONS.invalid.i18nKey,
      });
    }
  });
});
