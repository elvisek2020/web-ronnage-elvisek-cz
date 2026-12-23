import { SUPER_STATE_OFF } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { mapRights } from './map-rights';

const SPEED = { ...SUPER_STATE_OFF, speed: true };

describe('mapRights (M4.17)', () => {
  it('a player only looks, whatever an old state of the test mode says', () => {
    expect(mapRights('player', SUPER_STATE_OFF)).toEqual({ walk: false, jump: false });
    expect(mapRights('player', SPEED)).toEqual({ walk: false, jump: false });
    expect(mapRights(undefined, SPEED)).toEqual({ walk: false, jump: false });
  });

  it('staff jump, and walk by the map with any switch of the test mode on', () => {
    for (const role of ['gm', 'admin'] as const) {
      expect(mapRights(role, SUPER_STATE_OFF)).toEqual({ walk: false, jump: true });
      for (const key of ['speed', 'health', 'oneHit'] as const) {
        expect(mapRights(role, { ...SUPER_STATE_OFF, [key]: true })).toEqual({
          walk: true,
          jump: true,
        });
      }
    }
  });
});
