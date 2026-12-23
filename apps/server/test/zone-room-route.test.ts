/**
 * M4.15 long walks through the zone room (docs/milestones/M4.15.md §7, ADR 0048): `path.route`,
 * `path {extended}` legs under the same seq up to the exact goal, `route_ended` in combat, and the
 * metrics. The whole walk is fast (a mount-like speed), so the test stays short.
 */
import type { PathMessage, RouteEndedMessage, SelfMessage } from '@ronnage/protocol';
import { PROTOCOL_LIMITS } from '@ronnage/protocol';
import { applyDamage, MovePath, type Simulation } from '@ronnage/sim';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { COMBAT_ZONE, combatContent, testDeps } from './fixtures';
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

const ZONE = COMBAT_ZONE.id;
const SPEED = 40;
let harness: RoomHarness;

beforeAll(async () => {
  const content = combatContent();
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE,
      content: {
        ...content,
        balance: {
          ...content.balance,
          movement: {
            ...content.balance.movement,
            player_speed_mps: SPEED,
            route: {
              tile_m: 8,
              direct_length_m: 60,
              max_length_m: 4000,
              leg_min_m: 40,
              leg_s: 1.5,
              refill_min_m: 24,
              refill_s: 1,
              overlap_m: 6,
            },
          },
        },
      },
    }),
  );
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

async function enter(x: number, z: number): Promise<Player & { self: number }> {
  const character = harness.characters.add({ zoneId: ZONE, x, z });
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId };
}

describe('long walks', () => {
  it('answers a far click with the first leg and appends the rest while walking', async () => {
    const player = await enter(10, 290);
    player.room.send('move_to', { x: 280, z: 100, seq: 5 });
    const first = await player.log.next<PathMessage>('path');
    expect(first).toMatchObject({ seq: 5, speed: SPEED, route: { x: 280, z: 100 } });
    expect(first.route?.remainingM).toBeGreaterThan(330);
    expect(first).not.toHaveProperty('partial');
    await eventually(
      () =>
        expect(playerOf(player.room, player.self)).toMatchObject({ x: near(280), z: near(100) }),
      15_000,
    );
    const legs = player.log.all<PathMessage>('path').slice(1);
    expect(legs.length).toBeGreaterThan(3);
    expect(legs.every((leg) => leg.extended === true && leg.seq === 5)).toBe(true);
    expect(legs.every((leg) => leg.points.length <= PROTOCOL_LIMITS.maxPathPoints * 2)).toBe(true);
    const last = legs.at(-1);
    expect(last).not.toHaveProperty('route');
    expect(last?.points.slice(-2)).toEqual([280, 100]);
    expect(player.log.all('route_ended')).toEqual([]);
    const { metrics } = harness.deps;
    expect(await counterValue(metrics.pathSearches, { result: 'route' })).toBe(1);
    expect(await counterValue(metrics.pathSearches, { result: 'leg' })).toBe(legs.length);
    expect(await histogramCount(metrics.comfort.routeLength)).toBe(1);
    expect(await histogramCount(metrics.comfort.routeSearchDuration)).toBe(1);
    expect(await histogramCount(metrics.comfort.searchTickDuration)).toBeGreaterThan(10);
  }, 20_000);

  it('gives the rest up when the walking character is hit', async () => {
    const player = await enter(10, 290);
    player.room.send('move_to', { x: 280, z: 20, seq: 2 });
    const { route } = await player.log.next<PathMessage>('path');
    expect(route).toBeDefined();
    const { sim } = harness.colyseus.getRoomById(player.room.roomId) as unknown as {
      sim: Simulation;
    };
    applyDamage(
      { ...sim, world: sim.world, bus: sim.bus, clock: sim.clock, content: sim.content },
      player.self,
      1,
      null,
    );
    expect(await player.log.next('route_ended')).toEqual({
      seq: 2,
      reason: 'combat',
      i18nKey: 'notice.route.combat',
    } satisfies RouteEndedMessage);
    // The character finishes its leg and stands; no further leg comes.
    const last = player.log.all<PathMessage>('path').at(-1)?.points.slice(-2) ?? [];
    await eventually(() =>
      expect(playerOf(player.room, player.self)).toMatchObject({
        x: near(last[0] ?? 0),
        z: near(last[1] ?? 0),
        moving: false,
      }),
    );
    expect(last).not.toEqual([280, 20]);
    const { routesEnded } = harness.deps.metrics.comfort;
    expect(await counterValue(routesEnded, { reason: 'combat' })).toBe(1);
  });

  /** The room's sim of a player (tests only). */
  const simOf = (player: Player): Simulation =>
    (harness.colyseus.getRoomById(player.room.roomId) as unknown as { sim: Simulation }).sim;

  it('a takeover ends the walk: the new page knows neither its seq nor its destination', async () => {
    const player = await enter(10, 290);
    player.room.send('move_to', { x: 280, z: 20, seq: 5 });
    expect((await player.log.next<PathMessage>('path')).route).toBeDefined();
    const record = [...harness.characters.records.values()].find(
      (candidate) => candidate.name === playerOf(player.room, player.self)?.name,
    );
    if (!record) throw new Error('no record');
    const { world } = simOf(player);
    const next = await joinAs(harness, record);
    expect((await next.log.next<SelfMessage>('self')).entityId).toBe(player.self);
    await eventually(() => expect(world.has(player.self, MovePath)).toBe(false));
    await eventually(() =>
      expect(playerOf(next.room, player.self)).toMatchObject({ moving: false }),
    );
    const paths = next.log.all('path').length;
    const stood = { ...playerOf(next.room, player.self) };
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(next.log.all('path')).toHaveLength(paths);
    expect(playerOf(next.room, player.self)).toMatchObject({ x: stood.x, z: stood.z });
    // The new page may walk at once, with its own seq.
    next.room.send('move_to', { x: 60, z: 290, seq: 1 });
    await eventually(() => expect(next.log.all<PathMessage>('path').at(-1)?.seq).toBe(1));
  });

  it('a combat-logout linger stands still', async () => {
    const player = await enter(10, 290);
    const sim = simOf(player);
    applyDamage(
      { ...sim, world: sim.world, bus: sim.bus, clock: sim.clock, content: sim.content },
      player.self,
      1,
      null,
    );
    player.room.send('move_to', { x: 280, z: 20, seq: 5 });
    await player.log.next<PathMessage>('path');
    expect(sim.world.has(player.self, MovePath)).toBe(true);
    await player.room.leave();
    await eventually(() => expect(sim.world.has(player.self, MovePath)).toBe(false));
    expect(sim.world.exists(player.self)).toBe(true); // still there, it only stands
  });
});
