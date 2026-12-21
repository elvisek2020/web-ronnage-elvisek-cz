import {
  type AutoAttackMessage,
  ERROR_CODES,
  type MoveRejectedMessage,
  type PathMessage,
  type SelfMessage,
  STEER_HEARTBEAT_MS,
  type SteerAckMessage,
  type WelcomeMessage,
} from '@ronnage/protocol';
import { steerStepUnits } from '@ronnage/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  type BlockedRect,
  combatContent,
  COMBAT_ZONE,
  compiledTestMap,
  STRONG_MOB_AT,
  TEST_BALANCE,
  testDeps,
  WEAK_MOB,
  WEAK_MOB_AT,
} from './fixtures';
import {
  counterValue,
  eventually,
  joinAs,
  mobsOf,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';

/**
 * Keyboard steering through the room (M4.6.md §8, ADR 0022): `steer` -> sim `movement.steer`
 * (and `locomotion.set_run` first when `run` is present) -> `steer_ack` to the owner, refusals as
 * `move_rejected`, metrics. The combat arena gets a compiled map with one wall west of the town so
 * the character can slide along it. Needs the real `movement.steer` bodies (writer W1).
 */
const UNITS_PER_M = 1024;
/** 10 m thick wall west of the town (150, 150): blocked for x in [120, 130), z in [100, 200). */
const WALL: BlockedRect = { x0: 120, x1: 130, z0: 100, z1: 200 };
const STEER_MAP = compiledTestMap('map.test_steer', 300, 300, [WALL]);
const ZONE = COMBAT_ZONE.id;
const TOWN = COMBAT_ZONE.spawn_point;
/** 16-bit steering angles (0 = +Z, 16384 = +X). */
const EAST = 16_384;
const WEST = 49_152;
const NORTH_WEST = 40_960; // -x, -z
/** Units per step at 10 Hz: walk 5 m/s -> 512, run 7 m/s -> 717 (steerStepUnits). */
const TICK_MS = 100;
const WALK_STEP_UNITS = steerStepUnits(TEST_BALANCE.movement.player_speed_mps, TICK_MS);
const RUN_STEP_UNITS = steerStepUnits(
  TEST_BALANCE.movement.player_speed_mps * TEST_BALANCE.movement.run_factor,
  TICK_MS,
);
const TIMEOUT_MS = 20_000;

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
        zones: { [ZONE]: { ...COMBAT_ZONE, map: STEER_MAP.id } },
        maps: { [STEER_MAP.id]: STEER_MAP },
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Joined = Player & { self: number; characterId: string };

let names = 0;

async function joinAt(x: number, z: number): Promise<Joined> {
  names += 1;
  const character = harness.characters.add({ name: `Ridic${names}`, zoneId: ZONE, x, z });
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, characterId: character.id };
}

/** Sends `steer` now and repeats it (heartbeat, same payload) until the returned stop is called. */
function steerWithHeartbeat(
  player: Player,
  message: { angle: number | null; seq: number; run?: boolean },
): () => void {
  player.room.send('steer', message);
  const timer = setInterval(() => player.room.send('steer', message), STEER_HEARTBEAT_MS);
  return () => clearInterval(timer);
}

function acksOf(player: Player, seq: number): SteerAckMessage[] {
  return player.log.all<SteerAckMessage>('steer_ack').filter((ack) => ack.seq === seq);
}

async function ackWhere(
  player: Player,
  predicate: (ack: SteerAckMessage) => boolean,
  timeout = 3000,
): Promise<SteerAckMessage> {
  let found: SteerAckMessage | undefined;
  await eventually(() => {
    found = player.log.all<SteerAckMessage>('steer_ack').find(predicate);
    expect(found).toBeDefined();
  }, timeout);
  return found!;
}

const isUnitExact = (metres: number) => Number.isInteger(metres * UNITS_PER_M);

describe('ZoneRoom steering (M4.6)', () => {
  it('welcomes with the run factor of the content', async () => {
    const character = harness.characters.add({ name: 'Uvitani', zoneId: ZONE, ...TOWN });
    const player = await joinAs(harness, character);
    const welcome = await player.log.next<WelcomeMessage>('welcome');
    expect(welcome.runFactor).toBe(TEST_BALANCE.movement.run_factor);
    await player.room.leave();
  });

  it(
    'steers with exact 1/1024 m acks, stays alive on heartbeats and expires on silence',
    async () => {
      const startedBefore = await counterValue(harness.deps.metrics.steerStarted);
      const expiredBefore = await counterValue(harness.deps.metrics.steerEnded, {
        reason: 'expired',
      });
      const acksBefore = await counterValue(harness.deps.metrics.steerAcks);
      const player = await joinAt(TOWN.x, TOWN.z);
      const stop = steerWithHeartbeat(player, { angle: EAST, seq: 1 });
      await sleep(1500);
      const active = acksOf(player, 1);
      expect(active.length).toBeGreaterThanOrEqual(4);
      for (const ack of active) {
        expect(ack.active).toBe(true);
        expect(ack.ended).toBeUndefined();
        expect(ack.steps).toBeGreaterThanOrEqual(1);
        expect(isUnitExact(ack.x)).toBe(true);
        expect(isUnitExact(ack.z)).toBe(true);
        // Free walk east: exactly 0.5 m per applied step from the start, z unchanged.
        expect(Math.round(ack.x * UNITS_PER_M)).toBe(
          TOWN.x * UNITS_PER_M + ack.steps * WALK_STEP_UNITS,
        );
        expect(ack.z).toBe(TOWN.z);
      }
      // Cadence: the first ack after step 1, then every 2 steps; heartbeats kept it going > 0.6 s.
      expect(active[0]!.steps).toBe(1);
      for (let i = 1; i < active.length; i++) {
        expect(active[i]!.steps - active[i - 1]!.steps).toBeGreaterThanOrEqual(2);
        expect(active[i]!.tick).toBeGreaterThan(active[i - 1]!.tick);
      }
      expect(active.at(-1)!.steps).toBeGreaterThan(8);
      await eventually(() => expect(playerOf(player.room, player.self)?.moving).toBe(true));

      stop();
      const ended = await ackWhere(player, (a) => a.seq === 1 && !a.active, 2000);
      expect(ended.ended).toBe('expired');
      expect(isUnitExact(ended.x)).toBe(true);
      // Repeating the expired seq never revives it.
      const count = player.log.all('steer_ack').length;
      player.room.send('steer', { angle: EAST, seq: 1 });
      await sleep(400);
      expect(player.log.all('steer_ack')).toHaveLength(count);
      await eventually(() => expect(playerOf(player.room, player.self)?.moving).toBe(false));

      expect(await counterValue(harness.deps.metrics.steerStarted)).toBe(startedBefore + 1);
      expect(await counterValue(harness.deps.metrics.steerEnded, { reason: 'expired' })).toBe(
        expiredBefore + 1,
      );
      expect(await counterValue(harness.deps.metrics.steerAcks)).toBeGreaterThanOrEqual(
        acksBefore + active.length + 1,
      );
      await player.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    'slides along a wall (moving stays true) and stops on release',
    async () => {
      const player = await joinAt(WALL.x1 + 3, TOWN.z);
      // West into the wall: x stops exactly at its east face (130 m), never inside.
      const stopWest = steerWithHeartbeat(player, { angle: WEST, seq: 10 });
      await ackWhere(player, (a) => a.seq === 10 && a.active && a.x === WALL.x1, 4000);
      stopWest();
      // North-west: the x component is blocked, the z component slides along the face.
      const stopSlide = steerWithHeartbeat(player, { angle: NORTH_WEST, seq: 11 });
      await sleep(1500);
      const sliding = acksOf(player, 11);
      expect(sliding.length).toBeGreaterThanOrEqual(3);
      for (const ack of sliding) {
        expect(ack.active).toBe(true);
        expect(ack.x).toBe(WALL.x1);
      }
      expect(sliding.at(-1)!.z).toBeLessThan(TOWN.z - 3);
      expect(playerOf(player.room, player.self)?.moving).toBe(true);
      stopSlide();

      const releasedBefore = await counterValue(harness.deps.metrics.steerEnded, {
        reason: 'released',
      });
      player.room.send('steer', { angle: null, seq: 12 });
      // The release ends seq 11 and is acked itself (new seq, inactive, no steps).
      const released = await ackWhere(player, (a) => a.seq === 12);
      expect(released).toMatchObject({ steps: 0, active: false, ended: 'released' });
      expect(released.x).toBe(WALL.x1);
      await eventually(() => expect(playerOf(player.room, player.self)?.moving).toBe(false));
      expect(await counterValue(harness.deps.metrics.steerEnded, { reason: 'released' })).toBe(
        releasedBefore + 1,
      );
      expect(player.log.all('move_rejected')).toEqual([]);
      await player.room.leave();
    },
    TIMEOUT_MS,
  );

  it('ends steering with superseded when a move_to plans a path', async () => {
    const player = await joinAt(TOWN.x, TOWN.z);
    const stop = steerWithHeartbeat(player, { angle: EAST, seq: 20 });
    await ackWhere(player, (a) => a.seq === 20 && a.active);
    player.room.send('move_to', { x: TOWN.x, z: TOWN.z + 10, seq: 21 });
    stop();
    const ended = await ackWhere(player, (a) => a.seq === 20 && !a.active);
    expect(ended.ended).toBe('superseded');
    await expect(player.log.next<PathMessage>('path')).resolves.toMatchObject({ seq: 21 });
    await player.room.leave();
  });

  it('runs at 0.7 m per step with run: true', async () => {
    const player = await joinAt(TOWN.x, TOWN.z + 20);
    const stop = steerWithHeartbeat(player, { angle: EAST, seq: 30, run: true });
    await sleep(1000);
    stop();
    const acks = acksOf(player, 30).filter((a) => a.active);
    expect(acks.length).toBeGreaterThanOrEqual(3);
    for (const ack of acks) {
      expect(Math.round(ack.x * UNITS_PER_M)).toBe(
        TOWN.x * UNITS_PER_M + ack.steps * RUN_STEP_UNITS,
      );
    }
    expect([WALK_STEP_UNITS, RUN_STEP_UNITS]).toEqual([512, 717]);
    await player.room.leave();
  });

  it(
    'refuses steering of a dead character with move_rejected immobile',
    async () => {
      const victim = await joinAt(STRONG_MOB_AT.x, STRONG_MOB_AT.z + 4);
      await victim.log.next('died', 1, 8000);
      victim.room.send('steer', { angle: EAST, seq: 40 });
      const rejected = await victim.log.next<MoveRejectedMessage>('move_rejected');
      expect(rejected).toMatchObject({ seq: 40, reason: 'immobile' });
      const ack = await ackWhere(victim, (a) => a.seq === 40);
      expect(ack).toMatchObject({ active: false, steps: 0, ended: 'immobile' });
      await victim.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    'cancels the auto-attack when steering starts',
    async () => {
      const attacker = await joinAt(WEAK_MOB_AT.x + 2, WEAK_MOB_AT.z);
      let mobId = 0;
      await eventually(() => {
        mobId = mobsOf(attacker.room).find((m) => m.templateId === WEAK_MOB.id && !m.dead)?.id ?? 0;
        expect(mobId).toBeGreaterThan(0);
      });
      attacker.room.send('attack', { entityId: mobId, seq: 50 });
      await expect(attacker.log.next<AutoAttackMessage>('auto_attack')).resolves.toEqual({
        target: mobId,
      });
      const stop = steerWithHeartbeat(attacker, { angle: EAST, seq: 51 });
      await expect(attacker.log.next<AutoAttackMessage>('auto_attack', 2)).resolves.toEqual({
        target: null,
        reason: 'command',
      });
      stop();
      await attacker.room.leave();
    },
    TIMEOUT_MS,
  );

  it('rate-limits steer at 20 per second', async () => {
    const player = await joinAt(TOWN.x, TOWN.z - 20);
    player.room.send('steer', { angle: 'east', seq: 60 });
    await expect(player.log.next('error')).resolves.toEqual(ERROR_CODES.invalid_message);
    const limitedBefore = await counterValue(harness.deps.metrics.msgsRateLimited);
    for (let i = 0; i < 25; i++) player.room.send('steer', { angle: EAST, seq: 61 });
    await expect(player.log.next('error', 2)).resolves.toEqual(ERROR_CODES.rate_limited);
    expect(await counterValue(harness.deps.metrics.msgsRateLimited)).toBeGreaterThan(limitedBefore);
    await player.room.leave();
  });

  it('a takeover ends the old intent and forgets its seq (review fix correctness-1)', async () => {
    const first = await joinAt(TOWN.x - 10, TOWN.z + 30);
    const stop = steerWithHeartbeat(first, { angle: EAST, seq: 70 });
    await ackWhere(first, (a) => a.seq === 70 && a.active && a.steps >= 3);
    const record = harness.characters.records.get(first.characterId)!;
    const second = await joinAs(harness, record);
    const { entityId } = await second.log.next<SelfMessage>('self');
    stop();
    // The old page's intent ends with the takeover: the character stands still.
    await eventually(() => expect(playerOf(second.room, entityId)?.moving).toBe(false));
    const stoodAt = playerOf(second.room, entityId)!.x;
    await sleep(500);
    expect(playerOf(second.room, entityId)!.x).toBe(stoodAt);
    // The new page's counter restarted: a colliding seq 70 is a NEW intent, not a heartbeat.
    const stop2 = steerWithHeartbeat(second, { angle: WEST, seq: 70 });
    const ack = await ackWhere(second, (a) => a.seq === 70 && a.active && a.steps >= 1);
    stop2();
    expect(ack.x).toBeLessThan(stoodAt);
    expect(second.log.all<SteerAckMessage>('steer_ack').every((a) => a.x <= stoodAt)).toBe(true);
    await second.room.leave();
  });

  it('after a takeover, the released seq of the old page starts the new page steering', async () => {
    const first = await joinAt(TOWN.x - 10, TOWN.z - 30);
    const stop = steerWithHeartbeat(first, { angle: EAST, seq: 1 });
    await ackWhere(first, (a) => a.seq === 1 && a.active && a.steps >= 1);
    stop();
    first.room.send('steer', { angle: null, seq: 2 });
    await ackWhere(first, (a) => a.seq === 2 && !a.active);
    const record = harness.characters.records.get(first.characterId)!;
    const second = await joinAs(harness, record);
    const { entityId } = await second.log.next<SelfMessage>('self');
    await eventually(() => expect(playerOf(second.room, entityId)).toBeDefined());
    const x0 = playerOf(second.room, entityId)!.x;
    second.room.send('move_to', { x: x0, z: TOWN.z - 30, seq: 1 });
    const stop2 = steerWithHeartbeat(second, { angle: EAST, seq: 2 });
    const ack = await ackWhere(second, (a) => a.seq === 2 && a.active && a.steps >= 3);
    stop2();
    expect(ack.x).toBeGreaterThan(x0 + 1);
    await second.room.leave();
  });
});
