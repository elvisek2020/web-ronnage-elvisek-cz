import {
  MOVE_REJECT_REASONS,
  type MoveRejectedMessage,
  type PathMessage,
  type SelfMessage,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { compiledTestMap, testBalance, testDeps, zoneContent } from './fixtures';
import {
  counterValue,
  eventually,
  joinAs,
  near,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';

/**
 * Long detours (M4.2 §7.1, ADR 0012): a `move_to` whose shortest path is longer than
 * `max_path_length_m` but within `max_detour_path_length_m` walks the first `max_path_length_m`
 * metres and the owner gets `path {partial: true}`; a longer one is `move_rejected detour`.
 *
 * Test zone 120 x 120 m with two walls open to the south: the short wall (x 50–52, z 0–30) makes
 * (40,10) → (62,10) a ≈ 48 m detour (22 m straight), the long wall (x 90–92, z 0–60) makes
 * (80,10) → (102,10) a ≈ 104 m detour. Walk limit 30 m, search limit 80 m.
 */
const WALK_LIMIT_M = 30;
const DETOUR_LIMIT_M = 80;
const SPEED_MPS = 10;
const TEST_TIMEOUT_MS = 15_000;

const SHORT_WALL = { x0: 50, x1: 52, z0: 0, z1: 30 };
const LONG_WALL = { x0: 90, x1: 92, z0: 0, z1: 60 };
const MAP = compiledTestMap('map.test_detour', 120, 120, [SHORT_WALL, LONG_WALL]);
const ZONE = {
  id: 'zone.test_detour',
  name_key: 'zone.test_detour.name',
  size: { width: 120, depth: 120 },
  spawn_point: { x: 20, z: 100 },
  map: MAP.id,
  spawns: [],
  npcs: [],
  areas: [],
} as const;

let harness: RoomHarness;

beforeAll(async () => {
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE.id,
      content: zoneContent(
        { ...ZONE, spawns: [], npcs: [], areas: [] },
        {
          maps: [MAP],
          balance: testBalance({
            player_speed_mps: SPEED_MPS,
            max_path_length_m: WALK_LIMIT_M,
            max_detour_path_length_m: DETOUR_LIMIT_M,
          }),
        },
      ),
    }),
  );
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

async function joinAt(name: string, x: number, z: number): Promise<Player & { self: number }> {
  const character = harness.characters.add({ name, zoneId: ZONE.id, x, z, heading: 0 });
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId };
}

/** Length of a flattened `[x0, z0, x1, z1, ...]` polyline. */
function polylineLength(points: readonly number[]): number {
  let length = 0;
  for (let i = 2; i + 1 < points.length; i += 2) {
    length += Math.hypot(points[i]! - points[i - 2]!, points[i + 1]! - points[i - 1]!);
  }
  return length;
}

describe('ZoneRoom partial paths and detours (M4.2)', () => {
  it(
    'walks the first max_path_length_m metres of a long detour and marks the path partial',
    async () => {
      const metrics = harness.deps.metrics;
      const partialBefore = await counterValue(metrics.pathSearches, { result: 'partial' });
      const okBefore = await counterValue(metrics.pathSearches, { result: 'ok' });
      const a = await joinAt('Oklikář', 40, 10);

      a.room.send('move_to', { x: 62, z: 10, seq: 4 });
      const path = await a.log.next<PathMessage>('path');
      expect(path).toMatchObject({ seq: 4, speed: SPEED_MPS, partial: true });
      expect(path.points.slice(0, 2)).toEqual([40, 10]);
      expect(polylineLength(path.points)).toBeCloseTo(WALK_LIMIT_M, 3);
      const [endX, endZ] = path.points.slice(-2) as [number, number];
      // The cut point lies on the real route around the wall, not at the target.
      expect(Math.hypot(endX - 62, endZ - 10)).toBeGreaterThan(5);
      // Around the south end of the wall (the straight line east is blocked), outside the wall.
      expect(endZ).toBeGreaterThan(10);
      const inWall =
        endX >= SHORT_WALL.x0 &&
        endX < SHORT_WALL.x1 &&
        endZ >= SHORT_WALL.z0 &&
        endZ < SHORT_WALL.z1;
      expect(inWall).toBe(false);
      expect(path.points.some((v, i) => i % 2 === 1 && v > SHORT_WALL.z1)).toBe(true);
      expect(a.log.all('move_rejected')).toEqual([]);

      await eventually(
        () =>
          expect(playerOf(a.room, a.self)).toMatchObject({
            x: near(endX),
            z: near(endZ),
            moving: false,
          }),
        6000,
      );
      expect(await counterValue(metrics.pathSearches, { result: 'partial' })).toBe(
        partialBefore + 1,
      );
      expect(await counterValue(metrics.pathSearches, { result: 'ok' })).toBe(okBefore);
      await a.room.leave();
    },
    TEST_TIMEOUT_MS,
  );

  it('sends a short path without the partial field', async () => {
    const a = await joinAt('Přímák', 40, 50);
    a.room.send('move_to', { x: 45, z: 50, seq: 1 });
    const path = await a.log.next<PathMessage>('path');
    expect(path.seq).toBe(1);
    expect(path).not.toHaveProperty('partial');
    await a.room.leave();
  });

  it('refuses a detour longer than max_detour_path_length_m as detour, not too_far', async () => {
    const metrics = harness.deps.metrics;
    const detourBefore = await counterValue(metrics.pathSearches, { result: 'detour' });
    const a = await joinAt('Bloudil', 80, 10);

    a.room.send('move_to', { x: 102, z: 10, seq: 6 });
    const rejected = await a.log.next<MoveRejectedMessage>('move_rejected');
    expect(rejected).toEqual({
      seq: 6,
      reason: 'detour',
      i18nKey: MOVE_REJECT_REASONS.detour.i18nKey,
    });
    expect(a.log.all('path')).toEqual([]);
    expect(await counterValue(metrics.pathSearches, { result: 'detour' })).toBe(detourBefore + 1);
    expect(playerOf(a.room, a.self)).toMatchObject({ x: near(80), z: near(10), moving: false });
    await a.room.leave();
  });
});
