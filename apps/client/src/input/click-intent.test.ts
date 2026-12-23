import { describe, expect, it } from 'vitest';
import { leftClickIntent, rightClickIntent, type ClickedEntity } from './click-intent';
import { CLICK_ATTACK_MODES } from '../settings/settings-schema';

const GROUND = { x: 12.5, z: -4 };
const mob = (id: number, dead = false): ClickedEntity => ({ id, kind: 'mob', dead });
const player = (id: number, dead = false): ClickedEntity => ({ id, kind: 'player', dead });
const self: ClickedEntity = { id: 1, kind: 'self', dead: false };
const loot: ClickedEntity = { id: 30, kind: 'loot', dead: false };

describe('leftClickIntent (M4.8 §4)', () => {
  it.each(CLICK_ATTACK_MODES)('ground walks there (%s)', (mode) => {
    expect(leftClickIntent(null, GROUND, null, mode)).toEqual({ kind: 'move', x: 12.5, z: -4 });
    expect(leftClickIntent(null, GROUND, 7, mode)).toEqual({ kind: 'move', x: 12.5, z: -4 });
  });

  it.each(CLICK_ATTACK_MODES)('sky (no ground point, no entity) does nothing (%s)', (mode) => {
    expect(leftClickIntent(null, null, null, mode)).toEqual({ kind: 'none' });
  });

  it('instant: a living mob is attacked at once, selected or not', () => {
    expect(leftClickIntent(mob(7), GROUND, null, 'instant')).toEqual({ kind: 'attack', id: 7 });
    expect(leftClickIntent(mob(7), GROUND, 3, 'instant')).toEqual({ kind: 'attack', id: 7 });
    expect(leftClickIntent(mob(7), GROUND, 7, 'instant')).toEqual({ kind: 'attack', id: 7 });
  });

  it('second_click: the first click selects, a click on the selected mob attacks', () => {
    expect(leftClickIntent(mob(7), GROUND, null, 'second_click')).toEqual({
      kind: 'select',
      id: 7,
    });
    expect(leftClickIntent(mob(7), GROUND, 3, 'second_click')).toEqual({ kind: 'select', id: 7 });
    expect(leftClickIntent(mob(7), GROUND, 7, 'second_click')).toEqual({ kind: 'attack', id: 7 });
  });

  it.each(CLICK_ATTACK_MODES)('a dead mob is only selected (%s)', (mode) => {
    expect(leftClickIntent(mob(7, true), GROUND, null, mode)).toEqual({ kind: 'select', id: 7 });
    expect(leftClickIntent(mob(7, true), GROUND, 7, mode)).toEqual({ kind: 'select', id: 7 });
  });

  it.each(CLICK_ATTACK_MODES)('another player is only selected, never attacked (%s)', (mode) => {
    expect(leftClickIntent(player(9), GROUND, null, mode)).toEqual({ kind: 'select', id: 9 });
    expect(leftClickIntent(player(9), GROUND, 9, mode)).toEqual({ kind: 'select', id: 9 });
    expect(leftClickIntent(player(9, true), GROUND, null, mode)).toEqual({
      kind: 'select',
      id: 9,
    });
  });

  it.each(CLICK_ATTACK_MODES)('the own character does nothing (%s)', (mode) => {
    expect(leftClickIntent(self, GROUND, null, mode)).toEqual({ kind: 'none' });
    expect(leftClickIntent(self, GROUND, 1, mode)).toEqual({ kind: 'none' });
  });
});

describe('ground drops (M5 §10.6)', () => {
  it.each(CLICK_ATTACK_MODES)('a left click on a drop picks it up, never walks (%s)', (mode) => {
    expect(leftClickIntent(loot, GROUND, null, mode)).toEqual({ kind: 'pickup', id: 30 });
    expect(leftClickIntent(loot, GROUND, 30, mode)).toEqual({ kind: 'pickup', id: 30 });
  });

  it('a right click on a drop interacts (the app picks it up); a drag is the camera', () => {
    expect(rightClickIntent(loot, false)).toEqual({ kind: 'interact', id: 30 });
    expect(rightClickIntent(loot, true)).toEqual({ kind: 'none' });
  });
});

describe('people of the world (M6)', () => {
  const person: ClickedEntity = { id: -1003, kind: 'npc', dead: false };

  it.each(CLICK_ATTACK_MODES)('left and right click both talk, never attack (%s)', (mode) => {
    expect(leftClickIntent(person, GROUND, null, mode)).toEqual({ kind: 'interact', id: -1003 });
    expect(leftClickIntent(person, GROUND, -1003, mode)).toEqual({ kind: 'interact', id: -1003 });
    expect(rightClickIntent(person, false)).toEqual({ kind: 'interact', id: -1003 });
    expect(rightClickIntent(person, true)).toEqual({ kind: 'none' });
  });
});

describe('rightClickIntent (M4.8 §4)', () => {
  it('a click without drag on any other entity interacts (never attacks)', () => {
    expect(rightClickIntent(mob(7), false)).toEqual({ kind: 'interact', id: 7 });
    expect(rightClickIntent(mob(7, true), false)).toEqual({ kind: 'interact', id: 7 });
    expect(rightClickIntent(player(9), false)).toEqual({ kind: 'interact', id: 9 });
  });

  it('a drag is the camera: no intent, even over an entity', () => {
    expect(rightClickIntent(mob(7), true)).toEqual({ kind: 'none' });
    expect(rightClickIntent(player(9), true)).toEqual({ kind: 'none' });
    expect(rightClickIntent(null, true)).toEqual({ kind: 'none' });
  });

  it('the ground and the own character do nothing', () => {
    expect(rightClickIntent(null, false)).toEqual({ kind: 'none' });
    expect(rightClickIntent(self, false)).toEqual({ kind: 'none' });
  });
});
