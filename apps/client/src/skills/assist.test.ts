import { describe, expect, it } from 'vitest';
import { assistTarget, nearestAttacker } from './assist';

describe('nearestAttacker (T)', () => {
  const mob = (id: number, x: number, targetId: number, dead = false) => ({
    id,
    x,
    z: 0,
    dead,
    targetId,
  });

  it('picks the nearest living mob attacking the own character', () => {
    const mobs = [mob(4, 10, 1), mob(5, 3, 1), mob(6, 1, 2), mob(7, 2, 1, true)];
    expect(nearestAttacker(mobs, 1, { x: 0, z: 0 })).toBe(5);
    expect(nearestAttacker([mob(9, 5, 1), mob(8, 5, 1)], 1, { x: 0, z: 0 })).toBe(8);
    expect(nearestAttacker(mobs, 3, { x: 0, z: 0 })).toBeNull();
    expect(nearestAttacker([mob(9, 5, 1), mob(8, 50, 1)], 1, null)).toBe(8);
  });
});

describe('assistTarget (/assist)', () => {
  const players = [
    { id: 1, name: 'Ála', dead: false, targetId: 42 },
    { id: 2, name: 'Bořek', dead: false, targetId: 0 },
    { id: 3, name: 'Cyril', dead: false, targetId: 77 },
  ];
  const visible = (id: number) => id === 42;

  it('takes the visible target of the named player (case-insensitive)', () => {
    expect(assistTarget(players, 'ála', visible)).toEqual({ targetId: 42 });
    expect(assistTarget(players, ' ÁLA ', visible)).toEqual({ targetId: 42 });
  });

  it('says why it could not', () => {
    expect(assistTarget(players, 'Dana', visible)).toEqual({
      i18nKey: 'ui.skills.assist_not_found',
      params: { name: 'Dana' },
    });
    expect(assistTarget(players, 'bořek', visible)).toEqual({
      i18nKey: 'ui.skills.assist_no_target',
      params: { name: 'Bořek' },
    });
    expect(assistTarget(players, 'Cyril', visible)).toEqual({
      i18nKey: 'ui.skills.assist_no_target',
      params: { name: 'Cyril' },
    });
  });
});
