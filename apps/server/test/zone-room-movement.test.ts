import {
  ERROR_CODES,
  MOVE_REJECT_REASONS,
  type MoveRejectedMessage,
  type PathMessage,
  type SelfMessage,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  testBalance,
  testDeps,
  WALLED_HOUSE,
  WALLED_MAP,
  WALLED_ZONE,
  zoneContent,
} from './fixtures';
import {
  counterValue,
  eventually,
  histogramCount,
  joinAs,
  near,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';

/**
 * Movement through the room (M2.md §6.3, §6.7): `move_to` / `stop` -> sim `movement` -> `path` /
 * `move_rejected` to the owner, positions and `moving` in the state. The zone has a small compiled
 * map with one blocked house; a higher walking speed keeps the walks short.
 */
const SPEED_MPS = 10;
const ZONE = WALLED_ZONE.id;
const WALK_TEST_TIMEOUT_MS = 15_000;

let harness: RoomHarness;

beforeAll(async () => {
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE,
      content: zoneContent(WALLED_ZONE, {
        maps: [WALLED_MAP],
        balance: testBalance({ player_speed_mps: SPEED_MPS }),
      }),
    }),
  );
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Joins a character placed at (x, z) in the walled zone and waits until it sees itself. */
async function joinAt(name: string, x: number, z: number): Promise<Player & { self: number }> {
  const character = harness.characters.add({ name, zoneId: ZONE, x, z, heading: 0 });
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId };
}

describe('ZoneRoom movement', () => {
  it('sends the planned path to the owner only and walks the character to the target', async () => {
    const metrics = harness.deps.metrics;
    const okBefore = await counterValue(metrics.pathSearches, { result: 'ok' });
    const durationsBefore = await histogramCount(metrics.pathSearchDuration, { zone: ZONE });
    const nodesBefore = await histogramCount(metrics.pathSearchNodes, { zone: ZONE });

    const a = await joinAt('Alfa', 20, 60);
    const b = await joinAt('Beta', 24, 64);
    a.room.send('move_to', { x: 30, z: 60, seq: 7 });

    const path = await a.log.next<PathMessage>('path');
    expect(path).toMatchObject({ seq: 7, speed: SPEED_MPS });
    expect(Number.isInteger(path.tick)).toBe(true);
    expect(path.points.length % 2).toBe(0);
    expect(path.points.slice(0, 2)).toEqual([20, 60]);
    expect(path.points.slice(-2)).toEqual([30, 60]);

    // Both clients see the walk in the state: moving, then arrived at the target.
    await eventually(() => {
      expect(playerOf(a.room, a.self)?.moving).toBe(true);
      expect(playerOf(b.room, a.self)?.moving).toBe(true);
    });
    await eventually(() => {
      for (const viewer of [a, b]) {
        expect(playerOf(viewer.room, a.self)).toMatchObject({
          x: near(30),
          z: near(60),
          heading: near(Math.PI / 2), // atan2(dx, dz) walking east
          moving: false,
        });
      }
    });
    expect(b.log.all('path')).toEqual([]);
    expect(a.log.all('move_rejected')).toEqual([]);

    expect(await counterValue(metrics.pathSearches, { result: 'ok' })).toBe(okBefore + 1);
    expect(await histogramCount(metrics.pathSearchDuration, { zone: ZONE })).toBeGreaterThan(
      durationsBefore,
    );
    expect(await histogramCount(metrics.pathSearchNodes, { zone: ZONE })).toBe(nodesBefore + 1);
    await Promise.all([a.room.leave(), b.room.leave()]);
  });

  it(
    'echoes seq 0 when the client sends none and walks around the house',
    async () => {
      const a = await joinAt('Alfa', 55, 25);
      a.room.send('move_to', { x: 75, z: 25 });
      const path = await a.log.next<PathMessage>('path');
      expect(path.seq).toBe(0);
      // The straight line crosses the house: the smoothed path needs at least one corner.
      expect(path.points.length).toBeGreaterThanOrEqual(6);
      for (let i = 2; i < path.points.length - 2; i += 2) {
        const [x, z] = [path.points[i]!, path.points[i + 1]!];
        const inside =
          x > WALLED_HOUSE.x0 && x < WALLED_HOUSE.x1 && z > WALLED_HOUSE.z0 && z < WALLED_HOUSE.z1;
        expect(inside).toBe(false);
      }
      await eventually(
        () => expect(playerOf(a.room, a.self)).toMatchObject({ x: near(75), moving: false }),
        5000,
      );
      await a.room.leave();
    },
    WALK_TEST_TIMEOUT_MS,
  );

  it('stops a walking character on stop and keeps it standing', async () => {
    const a = await joinAt('Alfa', 20, 80);
    a.room.send('move_to', { x: 90, z: 80, seq: 1 });
    await a.log.next<PathMessage>('path');
    await eventually(() => expect(playerOf(a.room, a.self)?.moving).toBe(true));

    a.room.send('stop', { seq: 2 });
    await eventually(() => expect(playerOf(a.room, a.self)?.moving).toBe(false));
    const stoppedAt = playerOf(a.room, a.self)!.x;
    expect(stoppedAt).toBeGreaterThan(20);
    expect(stoppedAt).toBeLessThan(89);
    await sleep(300);
    expect(playerOf(a.room, a.self)!.x).toBe(stoppedAt);

    // Stopping a character that stands is fine (idempotent), never a rejection.
    a.room.send('stop', {});
    await sleep(300);
    expect(a.log.all('move_rejected')).toEqual([]);
    await a.room.leave();
  });

  it.each([
    ['blocked', { x: 65, z: 25 }],
    ['out_of_bounds', { x: -5, z: 60 }],
    ['too_far', { x: 115, z: 60 }],
  ] as const)('refuses a %s target with move_rejected and stays put', async (reason, target) => {
    const metrics = harness.deps.metrics;
    const before = await counterValue(metrics.pathSearches, { result: reason });
    const a = await joinAt('Alfa', 20, 60);
    const b = await joinAt('Beta', 22, 62);

    a.room.send('move_to', { ...target, seq: 9 });
    const rejected = await a.log.next<MoveRejectedMessage>('move_rejected');
    expect(rejected).toEqual({
      seq: 9,
      reason,
      i18nKey: MOVE_REJECT_REASONS[reason].i18nKey,
    });
    expect(a.log.all('path')).toEqual([]);
    expect(a.log.all('error')).toEqual([]);
    expect(b.log.all('move_rejected')).toEqual([]);
    expect(await counterValue(metrics.pathSearches, { result: reason })).toBe(before + 1);
    await sleep(200);
    expect(playerOf(a.room, a.self)).toMatchObject({ x: near(20), z: near(60), moving: false });
    await Promise.all([a.room.leave(), b.room.leave()]);
  });

  it(
    'keeps the running walk when a later move is refused',
    async () => {
      const a = await joinAt('Alfa', 20, 90);
      a.room.send('move_to', { x: 50, z: 90, seq: 1 });
      await a.log.next<PathMessage>('path');
      a.room.send('move_to', { x: 200, z: 90, seq: 2 }); // outside the 120 m zone
      await expect(a.log.next<MoveRejectedMessage>('move_rejected')).resolves.toMatchObject({
        seq: 2,
        reason: 'out_of_bounds',
      });
      await eventually(
        () => expect(playerOf(a.room, a.self)).toMatchObject({ x: near(50), moving: false }),
        5000,
      );
      await a.room.leave();
    },
    WALK_TEST_TIMEOUT_MS,
  );

  it('answers malformed movement messages with invalid_message (no move_rejected)', async () => {
    const a = await joinAt('Alfa', 20, 60);
    a.room.send('move_to', { x: 30 });
    await expect(a.log.next('error')).resolves.toEqual(ERROR_CODES.invalid_message);
    a.room.send('stop', { seq: -1 });
    await expect(a.log.next('error', 2)).resolves.toEqual(ERROR_CODES.invalid_message);
    a.room.send('move_to', { x: 30, z: 60, seq: 1, speed: 99 });
    await expect(a.log.next('error', 3)).resolves.toEqual(ERROR_CODES.invalid_message);
    await sleep(200);
    expect(a.log.all('move_rejected')).toEqual([]);
    expect(a.log.all('path')).toEqual([]);
    expect(a.room.connection.isOpen).toBe(true);
    await a.room.leave();
  });
});

/**
 * A quick "leave → join again" must spawn the character where it left (M2.md §6.5): the despawn
 * and the leave save run one tick after onLeave, and the DB record a rejoin loads in onAuth may
 * predate that save.
 */
describe('ZoneRoom quick rejoin', () => {
  async function walkTo(player: Player & { self: number }, x: number, z: number): Promise<void> {
    player.room.send('move_to', { x, z });
    await player.log.next<PathMessage>('path');
    await eventually(() =>
      expect(playerOf(player.room, player.self)).toMatchObject({
        x: near(x),
        z: near(z),
        moving: false,
      }),
    );
  }

  it(
    'spawns a character that rejoins at once at the position it left',
    async () => {
      const a = await joinAt('Rychlík', 20, 90);
      const character = [...harness.characters.records.values()].find((r) => r.name === 'Rychlík')!;
      await walkTo(a, 30, 90);
      // Leave and join again without waiting for the server's despawn tick.
      const [, again] = await Promise.all([a.room.leave(), joinAs(harness, character)]);
      const { entityId } = await again.log.next<SelfMessage>('self');
      await eventually(() =>
        expect(playerOf(again.room, entityId)).toMatchObject({ x: near(30), z: near(90) }),
      );
      await again.room.leave();
      await eventually(() =>
        expect(harness.characters.records.get(character.id)).toMatchObject({
          x: near(30),
          z: near(90),
        }),
      );
    },
    WALK_TEST_TIMEOUT_MS,
  );

  it(
    'uses the leave position and the saved version when onAuth loaded a stale record',
    async () => {
      const a = await joinAt('Pomalík', 20, 100);
      const characters = harness.characters;
      const stale = [...characters.records.values()].find((r) => r.name === 'Pomalík')!;
      await walkTo(a, 30, 100);
      await a.room.leave();
      // The leave save landed (version + 1) ...
      await eventually(() =>
        expect(characters.records.get(stale.id)?.version).toBe(stale.version + 1),
      );
      // ... but the rejoin's onAuth read the record before it did.
      const findOwned = characters.findOwned.bind(characters);
      characters.findOwned = () => Promise.resolve(stale);
      let again: Player;
      try {
        again = await joinAs(harness, stale);
      } finally {
        characters.findOwned = findOwned;
      }
      const { entityId } = await again.log.next<SelfMessage>('self');
      await eventually(() =>
        expect(playerOf(again.room, entityId)).toMatchObject({ x: near(30), z: near(100) }),
      );
      await again.room.leave();
      // The next save expects the version the leave save wrote, so it is not a conflict.
      await eventually(() =>
        expect(characters.records.get(stale.id)).toMatchObject({
          version: stale.version + 2,
          x: near(30),
          z: near(100),
        }),
      );
    },
    WALK_TEST_TIMEOUT_MS,
  );
});
