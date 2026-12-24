import { SUPER_STATE_OFF } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { NO_MAP_RIGHTS } from '../ui/atlas/types';
import { mapRights } from './map-rights';

const SPEED = { ...SUPER_STATE_OFF, speed: true };

describe('mapRights (M4.17)', () => {
  it('the location code is for staff who switched it on, never for a player (M4.18)', () => {
    expect(mapRights('gm', SUPER_STATE_OFF, true).coordinates).toBe(true);
    expect(mapRights('admin', SPEED, true).coordinates).toBe(true);
    expect(mapRights('player', SPEED, true).coordinates).toBe(false);
  });

  it('a player only looks, whatever an old state of the test mode says', () => {
    expect(mapRights('player', SUPER_STATE_OFF)).toEqual({
      walk: false,
      jump: false,
      coordinates: false,
      characters: false,
    });
    expect(mapRights('player', SPEED)).toEqual(NO_MAP_RIGHTS);
    expect(mapRights(undefined, SPEED)).toEqual(NO_MAP_RIGHTS);
  });

  it('staff jump, and walk by the map with any switch of the test mode on', () => {
    for (const role of ['gm', 'admin'] as const) {
      expect(mapRights(role, SUPER_STATE_OFF)).toEqual({
        walk: false,
        jump: true,
        coordinates: false,
        characters: true,
      });
      for (const key of ['speed', 'health', 'oneHit'] as const) {
        expect(mapRights(role, { ...SUPER_STATE_OFF, [key]: true })).toEqual({
          walk: true,
          jump: true,
          coordinates: false,
          characters: true,
        });
      }
    }
  });
});
