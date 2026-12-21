import { describe, expect, it } from 'vitest';
import { chooseMusic, MusicDirector, nextLocation } from './music-director';
import type { TownBounds } from './town-bounds';

const RULES = { combat_linger_s: 8, town_padding_m: 4 };
const BOX: TownBounds = { kind: 'box', minX: 0, maxX: 100, minZ: 0, maxZ: 100 };
const CIRCLE: TownBounds = { kind: 'circle', x: 60, z: 140, radius: 30 };

function worldDirector(bounds: TownBounds = BOX): MusicDirector {
  const director = new MusicDirector(RULES);
  director.setScreen('world');
  director.setTownBounds(bounds);
  return director;
}

describe('chooseMusic', () => {
  it('maps title and lobby to their music without ambient', () => {
    expect(chooseMusic({ screen: 'title', location: 'field', inCombat: true })).toEqual({
      music: 'title',
      ambient: null,
    });
    expect(chooseMusic({ screen: 'lobby', location: 'town', inCombat: false })).toEqual({
      music: 'lobby',
      ambient: null,
    });
    expect(chooseMusic({ screen: null, location: 'town', inCombat: false })).toEqual({
      music: null,
      ambient: null,
    });
  });

  it('plays the location in the world, combat over it, ambient always the location', () => {
    expect(chooseMusic({ screen: 'world', location: 'town', inCombat: false })).toEqual({
      music: 'town',
      ambient: 'town',
    });
    expect(chooseMusic({ screen: 'world', location: 'field', inCombat: true })).toEqual({
      music: 'combat',
      ambient: 'field',
    });
  });
});

describe('nextLocation', () => {
  it('enters the town only strictly inside and leaves it only beyond the padding', () => {
    expect(nextLocation('field', { x: 100, z: 50 }, BOX, 4)).toBe('field');
    expect(nextLocation('field', { x: 99.9, z: 50 }, BOX, 4)).toBe('town');
    expect(nextLocation('town', { x: 103, z: 50 }, BOX, 4)).toBe('town');
    expect(nextLocation('town', { x: 104.5, z: 50 }, BOX, 4)).toBe('field');
  });
});

describe('MusicDirector', () => {
  it('starts in town before the first position (the spawn is in town)', () => {
    expect(worldDirector().decide(0)).toEqual({ music: 'town', ambient: 'town' });
  });

  it('switches town/field with hysteresis at the walls', () => {
    const director = worldDirector();
    director.setSelfPosition({ x: 50, z: 50 });
    expect(director.decide(0).music).toBe('town');
    director.setSelfPosition({ x: 102, z: 50 });
    expect(director.decide(0).music).toBe('town');
    director.setSelfPosition({ x: 110, z: 50 });
    expect(director.decide(0)).toEqual({ music: 'field', ambient: 'field' });
    director.setSelfPosition({ x: 101, z: 50 });
    expect(director.decide(0).music).toBe('field');
    director.setSelfPosition({ x: 98, z: 50 });
    expect(director.decide(0).music).toBe('town');
  });

  it('uses the fallback circle around the spawn', () => {
    const director = worldDirector(CIRCLE);
    director.setSelfPosition({ x: 60, z: 160 });
    expect(director.decide(0).music).toBe('town');
    director.setSelfPosition({ x: 60, z: 173 });
    expect(director.decide(0).music).toBe('town');
    director.setSelfPosition({ x: 60, z: 175 });
    expect(director.decide(0).music).toBe('field');
  });

  it('keeps the location when the real scene replaces the fallback in the same zone', () => {
    const director = worldDirector(CIRCLE);
    director.setSelfPosition({ x: 300, z: 300 });
    director.setTownBounds(BOX);
    expect(director.decide(0).music).toBe('field');
  });

  it('plays combat while auto-attacking', () => {
    const director = worldDirector();
    director.setAutoAttacking(true);
    expect(director.decide(0)).toEqual({ music: 'combat', ambient: 'town' });
    expect(director.lingerEndsAt(0)).toBeNull();
    director.setAutoAttacking(false);
    expect(director.decide(0).music).toBe('town');
  });

  it('keeps combat for combat_linger_s after the last own combat event', () => {
    const director = worldDirector();
    director.markOwnCombat(1000);
    expect(director.decide(1000).music).toBe('combat');
    expect(director.decide(8999).music).toBe('combat');
    expect(director.lingerEndsAt(5000)).toBe(9000);
    expect(director.decide(9000).music).toBe('town');
    expect(director.lingerEndsAt(9000)).toBeNull();
  });

  it('drops combat on death until the character fights again', () => {
    const director = worldDirector();
    director.setAutoAttacking(true);
    director.markOwnCombat(0);
    director.died();
    expect(director.decide(100).music).toBe('town');
    expect(director.lingerEndsAt(100)).toBeNull();
    director.markOwnCombat(200);
    expect(director.decide(300).music).toBe('combat');
  });

  it('resets the world state when leaving the world', () => {
    const director = worldDirector();
    director.setSelfPosition({ x: 500, z: 500 });
    director.setAutoAttacking(true);
    director.setScreen('lobby');
    expect(director.decide(0)).toEqual({ music: 'lobby', ambient: null });
    director.setScreen('world');
    director.setTownBounds(BOX);
    expect(director.decide(0)).toEqual({ music: 'town', ambient: 'town' });
  });

  it('ignores positions before the zone is known', () => {
    const director = new MusicDirector(RULES);
    director.setScreen('world');
    director.setSelfPosition({ x: 500, z: 500 });
    director.setTownBounds(BOX);
    expect(director.decide(0).music).toBe('town');
  });
});
