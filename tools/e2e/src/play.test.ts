import type { MobStateView, PathMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { distance, type Point } from './movement';
import {
  PLAY_CONTENT,
  PLAY_LIMITS,
  PLAY_POINTS,
  PLAY_ROUTES,
  freshPlayPlayer,
  longWalkMismatch,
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

describe('longWalkMismatch', () => {
  const from = { x: 60, z: 140 };
  const target = { x: 20, z: 140 };
  const route = { ...target, remainingM: 174 };
  const base = { seq: 3, tick: 1, speed: 5 };
  const first: PathMessage = { ...base, points: [60, 140, 60, 80], route };
  const leg: PathMessage = { ...base, points: [60, 100, 20, 80], extended: true, route };
  const last: PathMessage = { ...base, points: [20, 90, 20, 140], extended: true };
  const mismatch = (...paths: PathMessage[]) => longWalkMismatch(paths, 3, from, target);

  it('accepts a first leg, extensions and re-timed paths up to the target', () => {
    expect(mismatch(first, leg, { ...leg, extended: false, retimed: true }, last)).toBeNull();
    expect(mismatch({ ...first, seq: 2 }, first, last)).toBeNull();
  });

  it('names what is wrong', () => {
    expect(mismatch()).toBe('no path with seq 3');
    expect(mismatch({ ...first, partial: true }, last)).toContain('partial');
    expect(mismatch({ ...first, points: [70, 140, 60, 80] }, last)).toContain('starts at');
    expect(mismatch(last)).toContain('partial or extended');
    expect(mismatch({ ...base, points: first.points }, last)).toContain('no route');
    expect(mismatch({ ...first, route: { ...route, x: 25 } }, last)).toContain('route to');
    expect(mismatch(first)).toBe('no next leg arrived');
    expect(mismatch(first, { ...base, points: last.points })).toContain('not extended');
    expect(mismatch(first, leg)).toContain('still has a route');
    expect(mismatch(first, { ...last, points: [20, 90, 20, 130] })).toContain('ends at');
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
      distance(PLAY_POINTS.spawn, PLAY_POINTS.behindWall),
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
    expect(PLAY_CONTENT.beginnerMobs).toEqual(['mob.field_longear', 'mob.moss_beetle']);
  });
});
