import { describe, expect, it } from 'vitest';
import { GM_COMMAND_NAMES, GM_REJECT_REASONS, GM_SUCCESS_KEYS, GmCommandSchema } from './chat';

describe('gm travel (M4.17)', () => {
  const ok = { cmd: 'travel', zoneId: 'zone.greenhollow', waystone: 'olsiny' } as const;

  it('is a gm command with one zone and one stone', () => {
    expect(GmCommandSchema.parse(ok)).toEqual(ok);
    for (const bad of [
      { ...ok, waystone: 'Olsiny' },
      { ...ok, waystone: '' },
      { ...ok, zoneId: 'greenhollow' },
      { ...ok, x: 1 },
      { cmd: 'travel', waystone: 'olsiny' },
    ]) {
      expect(GmCommandSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('has its answers', () => {
    expect(GM_COMMAND_NAMES.at(-1)).toBe('travel');
    expect(GM_SUCCESS_KEYS.travel).toBe('ui.gm.result.travelled');
    expect(Object.keys(GM_REJECT_REASONS)).toEqual(
      expect.arrayContaining(['travel_unknown', 'travel_dead', 'travel_unavailable']),
    );
  });
});
