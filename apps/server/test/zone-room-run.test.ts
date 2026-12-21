import {
  type CombatEventsMessage,
  ERROR_CODES,
  type PathMessage,
  type RunStateMessage,
  type SelfMessage,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  combatContent,
  COMBAT_ZONE,
  STRONG_MOB,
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
  near,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';

/**
 * Running through the room (M4.5.md §3, §8, ADR 0016): `set_run` / `move_to.run` -> sim
 * `locomotion` -> `run_state` and paths at `player_speed_mps x run_factor`; a walk/run switch
 * re-times the running path (`path {retimed: true}`, same seq); combat locks running for
 * `run_combat_lockout_s` (shortened to 1 s here). Also the M4.5 `MobState` fields `aggressive`
 * and `targetId`. Needs the real `locomotion` / `movement` bodies (writer W1).
 */
const ZONE = COMBAT_ZONE.id;
const TOWN = COMBAT_ZONE.spawn_point;
const WALK_MPS = TEST_BALANCE.movement.player_speed_mps;
const RUN_MPS = WALK_MPS * TEST_BALANCE.movement.run_factor;
const LOCKOUT_S = 1;
const RECONNECT_WINDOW_S = 1;
const RUN_TEST_TIMEOUT_MS = 20_000;
const SPEED_EPSILON = 1e-6;

let harness: RoomHarness;

beforeAll(async () => {
  const content = combatContent();
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE,
      reconnectWindowS: RECONNECT_WINDOW_S,
      content: {
        ...content,
        balance: {
          ...content.balance,
          movement: { ...content.balance.movement, run_combat_lockout_s: LOCKOUT_S },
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Joined = Player & { self: number; characterId: string };

let names = 0;

/** Joins a fresh character placed at (x, z) and waits until it sees itself. */
async function joinAt(x: number, z: number): Promise<Joined> {
  names += 1;
  const character = harness.characters.add({ name: `Bezec${names}`, zoneId: ZONE, x, z });
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, characterId: character.id };
}

/** The latest `run_state` the client received. */
function lastRunState(player: Player): RunStateMessage | undefined {
  return player.log.all<RunStateMessage>('run_state').at(-1);
}

/** Resolves with the first `path` received so far (or soon) that matches `predicate`. */
async function pathWhere(
  player: Player,
  predicate: (path: PathMessage) => boolean,
  timeout = 3000,
): Promise<PathMessage> {
  let found: PathMessage | undefined;
  await eventually(() => {
    found = player.log.all<PathMessage>('path').find(predicate);
    expect(found).toBeDefined();
  }, timeout);
  return found!;
}

describe('ZoneRoom running (M4.5)', () => {
  it('sends run_state after the spawn and after every set_run change', async () => {
    const player = await joinAt(TOWN.x, TOWN.z);
    await expect(player.log.next<RunStateMessage>('run_state')).resolves.toEqual({
      run: false,
      locked: false,
    });
    player.room.send('set_run', { run: true });
    await expect(player.log.next<RunStateMessage>('run_state', 2)).resolves.toEqual({
      run: true,
      locked: false,
    });
    // Idempotent: the same value again sends nothing.
    player.room.send('set_run', { run: true });
    await sleep(300);
    expect(player.log.all('run_state')).toHaveLength(2);
    player.room.send('set_run', { run: false });
    await expect(player.log.next<RunStateMessage>('run_state', 3)).resolves.toEqual({
      run: false,
      locked: false,
    });
    expect(player.log.all('error')).toEqual([]);
    await player.room.leave();
  });

  it('plans a move_to with run: true at the running speed and without it at the walking speed', async () => {
    const player = await joinAt(TOWN.x, TOWN.z);
    player.room.send('move_to', { x: TOWN.x + 20, z: TOWN.z, seq: 1, run: true });
    const running = await pathWhere(player, (p) => p.seq === 1);
    expect(running.speed).toBeCloseTo(RUN_MPS, 6);
    expect(running.retimed).toBeUndefined();
    await eventually(() => expect(lastRunState(player)).toEqual({ run: true, locked: false }));

    // `run` absent keeps the intent (still running); `run: false` walks.
    player.room.send('move_to', { x: TOWN.x, z: TOWN.z + 20, seq: 2 });
    const kept = await pathWhere(player, (p) => p.seq === 2);
    expect(kept.speed).toBeCloseTo(RUN_MPS, 6);
    player.room.send('move_to', { x: TOWN.x - 20, z: TOWN.z, seq: 3, run: false });
    const walking = await pathWhere(player, (p) => p.seq === 3 && p.retimed !== true);
    expect(walking.speed).toBeCloseTo(WALK_MPS, 6);
    await eventually(() => expect(lastRunState(player)).toEqual({ run: false, locked: false }));
    await player.room.leave();
  });

  it(
    're-times the running path on a walk/run switch (same seq, current position first)',
    async () => {
      const retimesBefore = await counterValue(harness.deps.metrics.pathRetimes);
      const player = await joinAt(TOWN.x, TOWN.z);
      const target = { x: TOWN.x + 60, z: TOWN.z };
      player.room.send('move_to', { ...target, seq: 4, run: true });
      const planned = await pathWhere(player, (p) => p.seq === 4);
      expect(planned.speed).toBeCloseTo(RUN_MPS, 6);
      await sleep(600);

      player.room.send('set_run', { run: false });
      const retimed = await pathWhere(player, (p) => p.retimed === true);
      expect(retimed.seq).toBe(4);
      expect(Math.abs(retimed.speed - WALK_MPS)).toBeLessThan(SPEED_EPSILON);
      expect(retimed.partial).toBeUndefined();
      expect(retimed.points.slice(-2)).toEqual(planned.points.slice(-2));
      // The first point is the server position at the switch: already on the way to the target.
      const [x0, z0] = [retimed.points[0]!, retimed.points[1]!];
      expect(x0).toBeGreaterThan(TOWN.x + 2);
      expect(x0).toBeLessThan(target.x);
      expect(z0).toBeCloseTo(TOWN.z, 3);
      const decoded = playerOf(player.room, player.self);
      expect(Math.abs((decoded?.x ?? 0) - x0)).toBeLessThan(2);
      expect(await counterValue(harness.deps.metrics.pathRetimes)).toBe(retimesBefore + 1);

      // Back to running: the same path again at the running speed; no new path was planned.
      player.room.send('set_run', { run: true });
      await eventually(() =>
        expect(player.log.all<PathMessage>('path').filter((p) => p.retimed === true)).toHaveLength(
          2,
        ),
      );
      const again = player.log.all<PathMessage>('path').filter((p) => p.retimed === true)[1]!;
      expect(again.seq).toBe(4);
      expect(again.speed).toBeCloseTo(RUN_MPS, 6);
      expect(player.log.all<PathMessage>('path').filter((p) => p.retimed !== true)).toHaveLength(1);
      await player.room.leave();
    },
    RUN_TEST_TIMEOUT_MS,
  );

  it(
    'locks running while fighting and unlocks it after the lockout',
    async () => {
      const lockoutsBefore = await counterValue(harness.deps.metrics.runLockouts);
      const attacker = await joinAt(WEAK_MOB_AT.x + 2, WEAK_MOB_AT.z);
      attacker.room.send('set_run', { run: true });
      await eventually(() => expect(lastRunState(attacker)).toEqual({ run: true, locked: false }));
      let mobId = 0;
      await eventually(() => {
        mobId = mobsOf(attacker.room).find((m) => m.templateId === WEAK_MOB.id && !m.dead)?.id ?? 0;
        expect(mobId).toBeGreaterThan(0);
      });

      attacker.room.send('attack', { entityId: mobId, seq: 1 });
      await eventually(() => expect(lastRunState(attacker)).toEqual({ run: true, locked: true }));
      const lockouts = await counterValue(harness.deps.metrics.runLockouts);
      expect(lockouts).toBeGreaterThan(lockoutsBefore);
      // Shift during the fight changes the intent, not the lockout: the counter stays.
      attacker.room.send('set_run', { run: false });
      await eventually(() => expect(lastRunState(attacker)).toEqual({ run: false, locked: true }));
      attacker.room.send('set_run', { run: true });
      await eventually(() => expect(lastRunState(attacker)).toEqual({ run: true, locked: true }));
      expect(await counterValue(harness.deps.metrics.runLockouts)).toBe(lockouts);

      // The mob dies; no swing for LOCKOUT_S -> the server pushes the unlock on its own.
      await eventually(() => {
        const events = attacker.log
          .all<CombatEventsMessage>('combat_events')
          .flatMap((m) => m.events);
        expect(events).toContainEqual(
          expect.objectContaining({ src: attacker.self, dst: mobId, killed: true }),
        );
      }, 8000);
      await eventually(
        () => expect(lastRunState(attacker)).toEqual({ run: true, locked: false }),
        LOCKOUT_S * 1000 + 3000,
      );
      attacker.room.send('move_to', { x: WEAK_MOB_AT.x + 30, z: WEAK_MOB_AT.z, seq: 9 });
      const path = await pathWhere(attacker, (p) => p.seq === 9 && p.retimed !== true);
      expect(path.speed).toBeCloseTo(RUN_MPS, 6);
      await attacker.room.leave();
    },
    RUN_TEST_TIMEOUT_MS,
  );

  it('sends run_state again to a connection that took over (intent kept)', async () => {
    const first = await joinAt(TOWN.x, TOWN.z);
    first.room.send('set_run', { run: true });
    await eventually(() => expect(lastRunState(first)).toEqual({ run: true, locked: false }));
    const record = harness.characters.records.get(first.characterId)!;
    const second = await joinAs(harness, record);
    await second.log.next<SelfMessage>('self');
    await expect(second.log.next<RunStateMessage>('run_state')).resolves.toEqual({
      run: true,
      locked: false,
    });
    await second.room.leave();
  });

  it('sends run_state again after a reconnection', async () => {
    const player = await joinAt(TOWN.x, TOWN.z);
    await player.log.next<RunStateMessage>('run_state');
    player.room.reconnection.enabled = true;
    player.room.reconnection.minUptime = 0;
    const reconnected = new Promise<void>((resolve) => player.room.onReconnect(() => resolve()));
    void player.room.leave(false); // drop without consent: the SDK reconnects on its own
    await reconnected;
    await player.log.next<SelfMessage>('self', 2);
    await expect(player.log.next<RunStateMessage>('run_state', 2)).resolves.toEqual({
      run: false,
      locked: false,
    });
    await player.room.leave();
  });

  it('rate-limits set_run at 4 per second', async () => {
    const player = await joinAt(TOWN.x, TOWN.z);
    await player.log.next<RunStateMessage>('run_state');
    const limitedBefore = await counterValue(harness.deps.metrics.msgsRateLimited);
    for (let i = 0; i < 5; i++) player.room.send('set_run', { run: i % 2 === 0 });
    await expect(player.log.next('error')).resolves.toEqual(ERROR_CODES.rate_limited);
    expect(await counterValue(harness.deps.metrics.msgsRateLimited)).toBe(limitedBefore + 1);
    await player.room.leave();
  });

  it('answers an invalid set_run with invalid_message', async () => {
    const player = await joinAt(TOWN.x, TOWN.z);
    player.room.send('set_run', { run: 'yes' });
    await expect(player.log.next('error')).resolves.toEqual(ERROR_CODES.invalid_message);
    player.room.send('move_to', { x: TOWN.x, z: TOWN.z, run: 1 });
    await expect(player.log.next('error', 2)).resolves.toEqual(ERROR_CODES.invalid_message);
    await player.room.leave();
  });
});

describe('ZoneRoom MobState M4.5 fields', () => {
  it(
    'projects aggressive and the auto-attack target (targetId) of a mob',
    async () => {
      const victim = await joinAt(STRONG_MOB_AT.x, STRONG_MOB_AT.z + 4);
      let mobId = 0;
      await eventually(() => {
        const mob = mobsOf(victim.room).find((m) => m.templateId === STRONG_MOB.id);
        expect(mob).toBeDefined();
        mobId = mob!.id;
        expect(mob!.aggressive).toBe(true);
      });
      // The aggressive mob attacks the newcomer: its targetId is the victim's entity.
      await eventually(
        () => expect(mobsOf(victim.room).find((m) => m.id === mobId)?.targetId).toBe(victim.self),
        5000,
      );
      // After the kill the mob attacks nobody.
      await victim.log.next('died', 1, 8000);
      await eventually(
        () => expect(mobsOf(victim.room).find((m) => m.id === mobId)?.targetId).toBe(0),
        5000,
      );
      await victim.room.leave();

      const peaceful = await joinAt(WEAK_MOB_AT.x + 3, WEAK_MOB_AT.z);
      await eventually(() => {
        const mob = mobsOf(peaceful.room).find((m) => m.templateId === WEAK_MOB.id && !m.dead);
        expect(mob).toMatchObject({ aggressive: false, targetId: 0, x: near(WEAK_MOB_AT.x) });
      }, 6000);
      await peaceful.room.leave();
    },
    RUN_TEST_TIMEOUT_MS,
  );
});
