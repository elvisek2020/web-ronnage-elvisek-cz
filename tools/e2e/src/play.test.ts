import type { MobStateView, PathMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { distance, type Point } from './movement';
import {
  PLAY_CONTENT,
  PLAY_LIMITS,
  PLAY_POINTS,
  PLAY_ROUTES,
  freshPlayPlayer,
  partialPathMismatch,
  pickBeginnerMob,
} from './play';

const mob = (id: number, templateId: string, x: number, z: number, dead = false): MobStateView => ({
  id,
  templateId,
  nameKey: `${templateId}.name`,
  level: 1,
  model: 'critter',
  color: '#ffffff',
  scale: 1,
  x,
  z,
  heading: 0,
  moving: false,
  hpPct: dead ? 0 : 100,
  dead,
  aggressive: false,
  targetId: 0,
  rare: false,
  casting: '',
  castMs: 0,
  eventMob: false,
});

describe('freshPlayPlayer', () => {
  it('generates a .test e-mail and a letters-only rune mage name of 13 characters', () => {
    const a = freshPlayPlayer();
    const b = freshPlayPlayer();
    expect(a.email).toMatch(/^e2e-play-[0-9a-f]{12}@ronnage\.test$/);
    expect(a.email).not.toBe(b.email);
    expect(a.characterName).toMatch(/^Novic[a-z]{8}$/);
    expect(a.classId).toBe('class.rune_mage');
    expect(freshPlayPlayer(() => 25).characterName).toBe('Noviczzzzzzzz');
  });
});

describe('pickBeginnerMob', () => {
  const own = { x: 83, z: 76 };
  it('picks the nearest living beginner mob and skips killed, dead and other templates', () => {
    const mobs = [
      mob(1, 'mob.grey_wolf', 83, 77),
      mob(2, 'mob.moss_beetle', 90, 76),
      mob(3, 'mob.field_longear', 84, 76, true),
      mob(4, 'mob.field_longear', 85, 76),
      mob(5, 'mob.field_longear', 86, 76),
    ];
    expect(pickBeginnerMob(mobs, own, new Set())?.id).toBe(4);
    expect(pickBeginnerMob(mobs, own, new Set([4]))?.id).toBe(5);
    expect(pickBeginnerMob(mobs, own, new Set([4, 5]))?.id).toBe(2);
    expect(pickBeginnerMob(mobs, own, new Set([2, 4, 5]))).toBeUndefined();
  });
});

describe('partialPathMismatch', () => {
  const from = { x: 60, z: 140 };
  /** Straight polyline east from `from` with the given length. */
  const path = (length: number, partial?: boolean): PathMessage => ({
    seq: 1,
    tick: 1,
    speed: 5,
    points: [from.x, from.z, from.x + length / 2, from.z, from.x + length / 2, from.z + length / 2],
    ...(partial === undefined ? {} : { partial }),
  });

  it('accepts a partial path cut to max_path_length_m', () => {
    expect(partialPathMismatch(path(160, true), from)).toBeNull();
    expect(partialPathMismatch(path(160.9, true), from)).toBeNull();
  });

  it('rejects a missing flag, a wrong length or a wrong start', () => {
    expect(partialPathMismatch(path(160), from)).toContain('path.partial is undefined');
    expect(partialPathMismatch(path(150, true), from)).toContain('partial path length 150.00 m');
    expect(partialPathMismatch(path(160, true), { x: 70, z: 140 })).toContain('starts at');
  });
});

describe('play routes and points', () => {
  it('keeps every leg below max_target_distance_m (80 m)', () => {
    const legs = (start: Point, route: readonly Point[]) =>
      route.map((point, i) => distance(i === 0 ? start : (route[i - 1] as Point), point));
    for (const leg of [
      ...legs(PLAY_POINTS.spawn, PLAY_ROUTES.spawnToMeadow),
      ...legs(PLAY_POINTS.meadow, PLAY_ROUTES.meadowToFord),
      ...legs(PLAY_POINTS.fordEast, PLAY_ROUTES.fordToSpawn),
      distance(PLAY_POINTS.spawn, PLAY_POINTS.partialTarget),
      distance(PLAY_POINTS.spawn, PLAY_POINTS.detourStart),
      distance(PLAY_POINTS.detourStart, PLAY_POINTS.detourTarget),
    ]) {
      expect(leg).toBeLessThanOrEqual(80);
    }
  });

  it('crosses the ford rect (x 111-117, z 92-98) from bank to bank', () => {
    expect(PLAY_POINTS.fordWest.x).toBeLessThan(111);
    expect(PLAY_POINTS.fordEast.x).toBeGreaterThan(PLAY_CONTENT.fordEastEdgeX);
    expect(PLAY_POINTS.fordWest.z).toBe(PLAY_POINTS.fordEast.z);
    expect(PLAY_POINTS.fordEast.z).toBeGreaterThan(92);
    expect(PLAY_POINTS.fordEast.z).toBeLessThan(98);
  });

  it('keeps the M4.2 acceptance numbers', () => {
    expect(PLAY_LIMITS.firstFightMinHpShare).toBe(0.5);
    expect(PLAY_LIMITS.levelUpBudget).toBe(240_000);
    expect(PLAY_CONTENT.maxPathLengthM).toBe(160);
    expect(PLAY_CONTENT.beginnerMobs).toEqual(['mob.field_longear', 'mob.moss_beetle']);
  });
});
