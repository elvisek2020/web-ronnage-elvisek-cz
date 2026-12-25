import { describe, expect, it } from 'vitest';
import { CLIENT_MESSAGE_RATE_LIMITS, CLIENT_MESSAGE_SCHEMAS } from './client-messages';
import { TRAVEL_REJECT_REASONS, WaystoneTravelSchema } from './travel';

describe('M6.2 travel messages', () => {
  it('registers waystone_travel right before the M6 messages with a rate limit', () => {
    const names = Object.keys(CLIENT_MESSAGE_SCHEMAS);
    expect(names[names.indexOf('npc_interact') - 1]).toBe('waystone_travel');
    expect(CLIENT_MESSAGE_RATE_LIMITS.waystone_travel).toBe(1);
  });

  it('accepts a snake_case target with an optional seq', () => {
    expect(WaystoneTravelSchema.safeParse({ to: 'rakosna' }).success).toBe(true);
    expect(WaystoneTravelSchema.safeParse({ to: 'u_hlasky', seq: 7 }).success).toBe(true);
  });

  it.each([
    [{}],
    [{ to: '' }],
    [{ to: 'Rakosna' }],
    [{ to: 'a'.repeat(33) }],
    [{ to: 'lipovec', seq: -1 }],
    [{ to: 'lipovec', extra: 1 }],
  ])('refuses %j', (payload) => {
    expect(WaystoneTravelSchema.safeParse(payload).success).toBe(false);
  });

  it('maps every reject reason to an error key', () => {
    for (const { i18nKey } of Object.values(TRAVEL_REJECT_REASONS)) {
      expect(i18nKey).toMatch(/^error\./);
    }
  });
});
