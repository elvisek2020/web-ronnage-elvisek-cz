import { describe, expect, it } from 'vitest';
import {
  AUTO_LOOT_CLIENT_MESSAGE_RATE_LIMITS,
  AUTO_LOOT_CLIENT_MESSAGE_SCHEMAS,
} from './auto-loot';
import { CLIENT_MESSAGE_RATE_LIMITS, CLIENT_MESSAGE_SCHEMAS } from './client-messages';
import { ERROR_CODES } from './errors';
import { LOOT_REJECT_REASONS, type LootRejectedMessage } from './inventory';
import { parseClientMessage } from './parse';
import { PROTOCOL_VERSION } from './version';

/** M4.10 (docs/milestones/M4.10.md §3.1, ADR 0035): `set_auto_loot {on}` (protocol v10). */
describe('set_auto_loot', () => {
  it('accepts exactly {on: boolean}', () => {
    for (const on of [true, false]) {
      expect(parseClientMessage('set_auto_loot', { on })).toEqual({
        ok: true,
        type: 'set_auto_loot',
        data: { on },
      });
    }
  });

  it.each([
    ['missing on', {}],
    ['string', { on: 'yes' }],
    ['number', { on: 1 }],
    ['null', { on: null }],
    ['extra key', { on: true, radius: 10 }],
    ['not an object', true],
  ])('refuses %s', (_label, payload) => {
    const result = parseClientMessage('set_auto_loot', payload);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toEqual(ERROR_CODES.invalid_message);
  });

  it('is rate-limited at 2/s and appended after the M7 messages in the client message lists', () => {
    expect(AUTO_LOOT_CLIENT_MESSAGE_RATE_LIMITS.set_auto_loot).toBe(2);
    expect(CLIENT_MESSAGE_RATE_LIMITS.set_auto_loot).toBe(2);
    expect(CLIENT_MESSAGE_SCHEMAS.set_auto_loot).toBe(
      AUTO_LOOT_CLIENT_MESSAGE_SCHEMAS.set_auto_loot,
    );
    // M6.2 appends `waystone_travel` after it; keep the relative order.
    for (const types of [
      Object.keys(CLIENT_MESSAGE_SCHEMAS),
      Object.keys(CLIENT_MESSAGE_RATE_LIMITS),
    ]) {
      const at = types.indexOf('hotbar_set');
      expect(types.slice(at, at + 2)).toEqual(['hotbar_set', 'set_auto_loot']);
    }
  });

  it('belongs to protocol v10', () => {
    expect(PROTOCOL_VERSION).toBeGreaterThanOrEqual(10);
  });
});

describe('loot_rejected auto flag (M4.10)', () => {
  it('is only ever the literal true on an inventory_full refusal', () => {
    const quiet: LootRejectedMessage = {
      lootId: 7,
      reason: 'inventory_full',
      i18nKey: LOOT_REJECT_REASONS.inventory_full.i18nKey,
      auto: true,
    };
    expect(quiet.auto).toBe(true);
    expect(LOOT_REJECT_REASONS.inventory_full.i18nKey).toBe('error.loot.inventory_full');
    // @ts-expect-error `auto` is the literal true or absent
    const wrong: LootRejectedMessage = { ...quiet, auto: false };
    expect(wrong).toBeDefined();
  });
});
