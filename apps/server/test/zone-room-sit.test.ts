import {
  type CombatEventsMessage,
  type CombatRejectedMessage,
  ERROR_CODES,
  type MoveRejectedMessage,
  type PathMessage,
  type SelfMessage,
  type SitRejectedMessage,
  type SitStateMessage,
  SIT_STAND_FIRST_I18N_KEY,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  combatContent,
  COMBAT_ZONE,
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
 * Sitting through the room (M4.8.md §3, §8, ADR 0025): `sit` -> sim `rest.sit` -> diff-based
 * `sit_state {sitting, regenFactor, reason?}` to the owner, `PlayerState.sitting` for everyone,
 * `sit_rejected` for a refused sit, stand-ups by the sim (own attack in reach), the state again
 * after takeover and reconnection, never persisted. M4.9 (M4.9.md §6.4): own movement while seated
 * is refused ("stand up first": `move_rejected immobile` / `combat_rejected out_of_range` with
 * `error.sit_stand_first`) and never stands the character up.
 */
const ZONE = COMBAT_ZONE.id;
const TOWN = COMBAT_ZONE.spawn_point;
const FACTOR = TEST_BALANCE.regen.sit_factor;
const RECONNECT_WINDOW_S = 1;
const SIT_TEST_TIMEOUT_MS = 20_000;

let harness: RoomHarness;

/**
 * The combat arena without wandering (M4.9): the weak vole stays exactly at `WEAK_MOB_AT`, so
 * "in reach" (≤ attack range + tolerance) and "out of reach" are deterministic for a seated player.
 */
function sitContent(): ReturnType<typeof combatContent> {
  const content = combatContent();
  return {
    ...content,
    balance: { ...content.balance, ai: { ...content.balance.ai, wander_radius_m: 0 } },
  };
}

beforeAll(async () => {
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE,
      reconnectWindowS: RECONNECT_WINDOW_S,
      content: sitContent(),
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

/** Joins a fresh character placed at (x, z) and waits until it sees itself and its sit_state. */
async function joinAt(x: number, z: number): Promise<Joined> {
  names += 1;
  const character = harness.characters.add({ name: `Odpocivajici${names}`, zoneId: ZONE, x, z });
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, characterId: character.id };
}

function sitStates(player: Player): SitStateMessage[] {
  return player.log.all<SitStateMessage>('sit_state');
}

/** Waits for a living weak mob in the client's view and returns its entity id. */
async function livingWeakMob(player: Player): Promise<number> {
  let mobId = 0;
  await eventually(() => {
    mobId = mobsOf(player.room).find((m) => m.templateId === WEAK_MOB.id && !m.dead)?.id ?? 0;
    expect(mobId).toBeGreaterThan(0);
  }, 6000);
  return mobId;
}

describe('ZoneRoom sitting (M4.8, M4.9)', () => {
  it('sends the initial sit_state without a reason, then sit/stand changes with command', async () => {
    const okBefore = await counterValue(harness.deps.metrics.sitRequests, { result: 'ok' });
    const commandStandsBefore = await counterValue(harness.deps.metrics.standUps, {
      reason: 'command',
    });
    const player = await joinAt(TOWN.x, TOWN.z);
    await expect(player.log.next<SitStateMessage>('sit_state')).resolves.toEqual({
      sitting: false,
      regenFactor: FACTOR,
    });
    expect(playerOf(player.room, player.self)?.sitting).toBe(false);

    player.room.send('sit', { sit: true });
    await expect(player.log.next<SitStateMessage>('sit_state', 2)).resolves.toEqual({
      sitting: true,
      regenFactor: FACTOR,
      reason: 'command',
    });
    await eventually(() => expect(playerOf(player.room, player.self)?.sitting).toBe(true));
    expect(playerOf(player.room, player.self)?.moving).toBe(false);

    await sleep(600); // refill the 2/s bucket
    // Idempotent: sitting down again changes nothing and sends nothing.
    player.room.send('sit', { sit: true });
    await sleep(300);
    expect(sitStates(player)).toHaveLength(2);

    player.room.send('sit', { sit: false });
    await expect(player.log.next<SitStateMessage>('sit_state', 3)).resolves.toEqual({
      sitting: false,
      regenFactor: FACTOR,
      reason: 'command',
    });
    await eventually(() => expect(playerOf(player.room, player.self)?.sitting).toBe(false));
    expect(player.log.all('sit_rejected')).toEqual([]);
    expect(player.log.all('error')).toEqual([]);
    expect(await counterValue(harness.deps.metrics.sitRequests, { result: 'ok' })).toBe(
      okBefore + 3,
    );
    expect(await counterValue(harness.deps.metrics.standUps, { reason: 'command' })).toBe(
      commandStandsBefore + 1,
    );
    await player.room.leave();
  });

  it('shows the seated posture to another client in the AOI', async () => {
    const sitter = await joinAt(TOWN.x, TOWN.z);
    const watcher = await joinAt(TOWN.x + 3, TOWN.z);
    await eventually(() => expect(playerOf(watcher.room, sitter.self)?.sitting).toBe(false));
    sitter.room.send('sit', { sit: true });
    await eventually(() => expect(playerOf(watcher.room, sitter.self)?.sitting).toBe(true));
    // Only the owner gets sit_state: the watcher has just its own initial one.
    expect(sitStates(watcher)).toEqual([{ sitting: false, regenFactor: FACTOR }]);
    sitter.room.send('sit', { sit: false });
    await eventually(() => expect(playerOf(watcher.room, sitter.self)?.sitting).toBe(false));
    await sitter.room.leave();
    await watcher.room.leave();
  });

  it('M4.9: refuses an own move_to while seated (stand up first) and keeps sitting', async () => {
    const moveBefore = await counterValue(harness.deps.metrics.standFirstRefusals, {
      intent: 'move',
    });
    const immobileBefore = await counterValue(harness.deps.metrics.pathSearches, {
      result: 'immobile',
    });
    const actionBefore = await counterValue(harness.deps.metrics.standUps, { reason: 'action' });
    const player = await joinAt(TOWN.x, TOWN.z);
    await player.log.next<SitStateMessage>('sit_state');
    player.room.send('sit', { sit: true });
    await player.log.next<SitStateMessage>('sit_state', 2);

    player.room.send('move_to', { x: TOWN.x + 6, z: TOWN.z, seq: 1 });
    await expect(player.log.next<MoveRejectedMessage>('move_rejected')).resolves.toEqual({
      seq: 1,
      reason: 'immobile',
      i18nKey: SIT_STAND_FIRST_I18N_KEY,
    });
    await sleep(300);
    expect(sitStates(player)).toHaveLength(2);
    expect(player.log.all<PathMessage>('path')).toEqual([]);
    expect(playerOf(player.room, player.self)?.sitting).toBe(true);
    expect(playerOf(player.room, player.self)?.moving).toBe(false);
    expect(await counterValue(harness.deps.metrics.standFirstRefusals, { intent: 'move' })).toBe(
      moveBefore + 1,
    );
    expect(await counterValue(harness.deps.metrics.pathSearches, { result: 'immobile' })).toBe(
      immobileBefore + 1,
    );
    expect(await counterValue(harness.deps.metrics.standUps, { reason: 'action' })).toBe(
      actionBefore,
    );
    await player.room.leave();
  });

  it('M4.9: refuses a new steer intent while seated; its heartbeats change nothing', async () => {
    const steerBefore = await counterValue(harness.deps.metrics.standFirstRefusals, {
      intent: 'steer',
    });
    const player = await joinAt(TOWN.x, TOWN.z);
    await player.log.next<SitStateMessage>('sit_state');
    player.room.send('sit', { sit: true });
    await player.log.next<SitStateMessage>('sit_state', 2);

    player.room.send('steer', { angle: 16384, seq: 5 });
    await expect(player.log.next<MoveRejectedMessage>('move_rejected')).resolves.toEqual({
      seq: 5,
      reason: 'immobile',
      i18nKey: SIT_STAND_FIRST_I18N_KEY,
    });
    // Heartbeats of the refused intent (same seq) never revive it and are not answered again.
    for (let i = 0; i < 4; i++) {
      await sleep(200);
      player.room.send('steer', { angle: 16384, seq: 5 });
    }
    await sleep(300);
    expect(player.log.all<MoveRejectedMessage>('move_rejected')).toHaveLength(1);
    expect(sitStates(player)).toHaveLength(2);
    expect(playerOf(player.room, player.self)?.sitting).toBe(true);
    expect(playerOf(player.room, player.self)?.moving).toBe(false);
    // Releasing the keys is always fine.
    player.room.send('steer', { angle: null, seq: 5 });
    await sleep(200);
    expect(player.log.all<MoveRejectedMessage>('move_rejected')).toHaveLength(1);
    expect(await counterValue(harness.deps.metrics.standFirstRefusals, { intent: 'steer' })).toBe(
      steerBefore + 1,
    );
    await player.room.leave();
  });

  it(
    'M4.9: refuses a seated attack on a mob out of reach with out_of_range (stand up first)',
    async () => {
      const attackBefore = await counterValue(harness.deps.metrics.standFirstRefusals, {
        intent: 'attack',
      });
      // The vole does not wander here (sitContent): 16 m is far out of reach.
      const player = await joinAt(WEAK_MOB_AT.x + 16, WEAK_MOB_AT.z);
      await player.log.next<SitStateMessage>('sit_state');
      const mobId = await livingWeakMob(player);
      player.room.send('sit', { sit: true });
      await player.log.next<SitStateMessage>('sit_state', 2);
      player.room.send('attack', { entityId: mobId, seq: 1 });
      await expect(player.log.next<CombatRejectedMessage>('combat_rejected')).resolves.toEqual({
        action: 'attack',
        reason: 'out_of_range',
        i18nKey: SIT_STAND_FIRST_I18N_KEY,
      });
      await sleep(300);
      expect(sitStates(player)).toHaveLength(2);
      expect(player.log.all('auto_attack')).toEqual([]);
      expect(playerOf(player.room, player.self)?.sitting).toBe(true);
      expect(
        await counterValue(harness.deps.metrics.standFirstRefusals, { intent: 'attack' }),
      ).toBe(attackBefore + 1);
      await player.room.leave();
    },
    SIT_TEST_TIMEOUT_MS,
  );

  it('M4.9: standing up first (sit false) lets the next move_to walk (reason command)', async () => {
    const actionBefore = await counterValue(harness.deps.metrics.standUps, { reason: 'action' });
    const player = await joinAt(TOWN.x, TOWN.z);
    await player.log.next<SitStateMessage>('sit_state');
    player.room.send('sit', { sit: true });
    await player.log.next<SitStateMessage>('sit_state', 2);

    // Same tick on the server: commands keep their order, so this is "stand up, then walk".
    player.room.send('sit', { sit: false });
    player.room.send('move_to', { x: TOWN.x + 6, z: TOWN.z, seq: 2 });
    await expect(player.log.next<SitStateMessage>('sit_state', 3)).resolves.toEqual({
      sitting: false,
      regenFactor: FACTOR,
      reason: 'command',
    });
    await eventually(() =>
      expect(player.log.all<PathMessage>('path').some((p) => p.seq === 2)).toBe(true),
    );
    expect(player.log.all('move_rejected')).toEqual([]);
    await eventually(() => expect(playerOf(player.room, player.self)?.sitting).toBe(false));
    expect(await counterValue(harness.deps.metrics.standUps, { reason: 'action' })).toBe(
      actionBefore,
    );
    await player.room.leave();
  });

  it(
    'stands up when the seated character starts an attack in reach (reason action)',
    async () => {
      // M4.9: in reach (1.5 m ≤ attack range 2 + tolerance 0.5): no approach path is needed.
      const player = await joinAt(WEAK_MOB_AT.x + 1.5, WEAK_MOB_AT.z);
      await player.log.next<SitStateMessage>('sit_state');
      const mobId = await livingWeakMob(player);
      player.room.send('sit', { sit: true });
      await player.log.next<SitStateMessage>('sit_state', 2);
      player.room.send('attack', { entityId: mobId, seq: 1 });
      await expect(player.log.next<SitStateMessage>('sit_state', 3)).resolves.toEqual({
        sitting: false,
        regenFactor: FACTOR,
        reason: 'action',
      });
      await eventually(() =>
        expect(player.log.all('auto_attack')).toContainEqual(
          expect.objectContaining({ target: mobId }),
        ),
      );
      await player.room.leave();
    },
    SIT_TEST_TIMEOUT_MS,
  );

  it(
    'refuses sitting right after a hit with sit_rejected in_combat',
    async () => {
      const inCombatBefore = await counterValue(harness.deps.metrics.sitRequests, {
        result: 'in_combat',
      });
      const player = await joinAt(WEAK_MOB_AT.x + 2, WEAK_MOB_AT.z);
      await player.log.next<SitStateMessage>('sit_state');
      const mobId = await livingWeakMob(player);
      player.room.send('attack', { entityId: mobId, seq: 1 });
      await eventually(() => {
        const swings = player.log
          .all<CombatEventsMessage>('combat_events')
          .flatMap((m) => m.events)
          .filter((e) => e.src === player.self || e.dst === player.self);
        expect(swings.length).toBeGreaterThan(0);
      }, 8000);
      player.room.send('sit', { sit: true });
      await expect(player.log.next<SitRejectedMessage>('sit_rejected')).resolves.toEqual({
        reason: 'in_combat',
        i18nKey: 'error.sit_in_combat',
      });
      await sleep(200);
      expect(sitStates(player)).toEqual([{ sitting: false, regenFactor: FACTOR }]);
      expect(playerOf(player.room, player.self)?.sitting).toBe(false);
      expect(await counterValue(harness.deps.metrics.sitRequests, { result: 'in_combat' })).toBe(
        inCombatBefore + 1,
      );
      await player.room.leave();
    },
    SIT_TEST_TIMEOUT_MS,
  );

  it(
    'refuses sitting while dead with sit_rejected dead',
    async () => {
      const deadBefore = await counterValue(harness.deps.metrics.sitRequests, { result: 'dead' });
      const victim = await joinAt(STRONG_MOB_AT.x, STRONG_MOB_AT.z + 4);
      await victim.log.next('died', 1, 8000);
      victim.room.send('sit', { sit: true });
      await expect(victim.log.next<SitRejectedMessage>('sit_rejected')).resolves.toEqual({
        reason: 'dead',
        i18nKey: 'error.sit_dead',
      });
      expect(playerOf(victim.room, victim.self)?.sitting).toBe(false);
      expect(await counterValue(harness.deps.metrics.sitRequests, { result: 'dead' })).toBe(
        deadBefore + 1,
      );
      await victim.room.leave();
    },
    SIT_TEST_TIMEOUT_MS,
  );

  it('sends the seated state without a reason to a connection that took over', async () => {
    const first = await joinAt(TOWN.x, TOWN.z);
    await first.log.next<SitStateMessage>('sit_state');
    first.room.send('sit', { sit: true });
    await first.log.next<SitStateMessage>('sit_state', 2);
    const record = harness.characters.records.get(first.characterId)!;
    const second = await joinAs(harness, record);
    const { entityId } = await second.log.next<SelfMessage>('self');
    expect(entityId).toBe(first.self);
    await expect(second.log.next<SitStateMessage>('sit_state')).resolves.toEqual({
      sitting: true,
      regenFactor: FACTOR,
    });
    await eventually(() => expect(playerOf(second.room, entityId)?.sitting).toBe(true));
    await expect(first.log.next('error')).resolves.toEqual(ERROR_CODES.kicked_duplicate_login);
    await second.room.leave();
  });

  it('sends the seated state without a reason again after a reconnection', async () => {
    const player = await joinAt(TOWN.x, TOWN.z);
    await player.log.next<SitStateMessage>('sit_state');
    player.room.send('sit', { sit: true });
    await player.log.next<SitStateMessage>('sit_state', 2);
    player.room.reconnection.enabled = true;
    player.room.reconnection.minUptime = 0;
    const reconnected = new Promise<void>((resolve) => player.room.onReconnect(() => resolve()));
    void player.room.leave(false); // drop without consent: the SDK reconnects on its own
    await reconnected;
    await player.log.next<SelfMessage>('self', 2);
    await expect(player.log.next<SitStateMessage>('sit_state', 3)).resolves.toEqual({
      sitting: true,
      regenFactor: FACTOR,
    });
    expect(playerOf(player.room, player.self)?.sitting).toBe(true);
    await player.room.leave();
  });

  it('never persists the posture: a fresh login after leaving seated stands', async () => {
    const first = await joinAt(TOWN.x, TOWN.z);
    await first.log.next<SitStateMessage>('sit_state');
    first.room.send('sit', { sit: true });
    await first.log.next<SitStateMessage>('sit_state', 2);
    await first.room.leave(); // out of combat: despawns at once (no combat-logout linger)
    await eventually(() =>
      expect(harness.characters.savesOf(first.characterId).length).toBeGreaterThan(0),
    );
    const record = harness.characters.records.get(first.characterId)!;
    const again = await joinAs(harness, record);
    const { entityId } = await again.log.next<SelfMessage>('self');
    await expect(again.log.next<SitStateMessage>('sit_state')).resolves.toEqual({
      sitting: false,
      regenFactor: FACTOR,
    });
    await eventually(() => expect(playerOf(again.room, entityId)?.sitting).toBe(false));
    await again.room.leave();
  });

  it('rate-limits sit at 2 per second', async () => {
    const player = await joinAt(TOWN.x, TOWN.z);
    await player.log.next<SitStateMessage>('sit_state');
    const limitedBefore = await counterValue(harness.deps.metrics.msgsRateLimited);
    for (let i = 0; i < 3; i++) player.room.send('sit', { sit: i % 2 === 0 });
    await expect(player.log.next('error')).resolves.toEqual(ERROR_CODES.rate_limited);
    await sleep(200);
    expect(player.log.all('error')).toHaveLength(1);
    expect(await counterValue(harness.deps.metrics.msgsRateLimited)).toBe(limitedBefore + 1);
    await player.room.leave();
  });

  it('answers a malformed sit with invalid_message', async () => {
    const player = await joinAt(TOWN.x, TOWN.z);
    player.room.send('sit', { sit: 'yes' });
    await expect(player.log.next('error')).resolves.toEqual(ERROR_CODES.invalid_message);
    player.room.send('sit', { sit: true, extra: 1 });
    await expect(player.log.next('error', 2)).resolves.toEqual(ERROR_CODES.invalid_message);
    expect(player.log.all('sit_rejected')).toEqual([]);
    await player.room.leave();
  });
});
