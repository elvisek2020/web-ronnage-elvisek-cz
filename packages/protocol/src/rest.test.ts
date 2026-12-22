import { describe, expect, it } from 'vitest';
import {
  CLIENT_MESSAGE_RATE_LIMITS,
  CLIENT_MESSAGE_TYPES,
  PROTOCOL_VERSION,
  SIT_CHANGE_REASONS,
  SIT_RATE_LIMIT,
  SIT_REJECT_REASONS,
  parseClientMessage,
  type PlayerStateView,
  type ServerMessages,
  type SitStateMessage,
} from './index';

describe('resting protocol (M4.8, shipped in v9)', () => {
  it('is protocol version 10 (M4.8 shipped in v9, M4.10 bumps to 10)', () => {
    expect(PROTOCOL_VERSION).toBe(10);
  });

  it('accepts sit with a boolean only and no extra keys', () => {
    expect(parseClientMessage('sit', { sit: true }).ok).toBe(true);
    expect(parseClientMessage('sit', { sit: false }).ok).toBe(true);
    expect(parseClientMessage('sit', {}).ok).toBe(false);
    expect(parseClientMessage('sit', { sit: 1 }).ok).toBe(false);
    expect(parseClientMessage('sit', { sit: 'yes' }).ok).toBe(false);
    expect(parseClientMessage('sit', { sit: true, regen: 9 }).ok).toBe(false);
  });

  it('follows steer and the M5 inventory messages in the client message list and has a rate limit of 2/s', () => {
    // M5 inserts its inventory messages between steer and sit, M7 appends skill_use and hotbar_set.
    expect(CLIENT_MESSAGE_TYPES.indexOf('sit')).toBeGreaterThan(
      CLIENT_MESSAGE_TYPES.indexOf('steer'),
    );
    expect(CLIENT_MESSAGE_TYPES.indexOf('sit')).toBeGreaterThan(
      CLIENT_MESSAGE_TYPES.indexOf('loot_pickup'),
    );
    // M6.2 appends `waystone_travel` after the M7 entries (travel.ts); keep the relative order.
    const at = CLIENT_MESSAGE_TYPES.indexOf('sit');
    expect(CLIENT_MESSAGE_TYPES.slice(at, at + 3)).toEqual(['sit', 'skill_use', 'hotbar_set']);
    expect(CLIENT_MESSAGE_RATE_LIMITS.sit).toBe(SIT_RATE_LIMIT);
    expect(SIT_RATE_LIMIT).toBe(2);
  });

  it('maps every sit rejection reason to an error i18n key', () => {
    expect(Object.keys(SIT_REJECT_REASONS).sort()).toEqual(['dead', 'in_combat', 'invalid']);
    for (const { i18nKey } of Object.values(SIT_REJECT_REASONS)) {
      expect(i18nKey).toMatch(/^error\./);
    }
  });

  it('types sit_state and sit_rejected as server messages and sitting in the player view', () => {
    const state: ServerMessages['sit_state'] = { sitting: true, regenFactor: 3, reason: 'command' };
    const initial: SitStateMessage = { sitting: false, regenFactor: 3 };
    const rejected: ServerMessages['sit_rejected'] = {
      reason: 'in_combat',
      i18nKey: SIT_REJECT_REASONS.in_combat.i18nKey,
    };
    const seated: Pick<PlayerStateView, 'sitting' | 'dead' | 'moving'> = {
      sitting: true,
      dead: false,
      moving: false,
    };
    expect(state.reason).toBe('command');
    expect(initial.reason).toBeUndefined();
    expect(rejected.i18nKey).toBe('error.sit_in_combat');
    expect(seated.sitting).toBe(true);
    expect(SIT_CHANGE_REASONS).toEqual(['command', 'action', 'attacked', 'died']);
  });
});
