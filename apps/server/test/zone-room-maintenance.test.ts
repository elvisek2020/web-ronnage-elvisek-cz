/**
 * P1.2 announced maintenance through the zone room (docs/milestones/P1.2.md §5.2, §13.1): notices
 * after `welcome`, reminders, the drain at `shutdownAt` (closing → error 4010 → close, every
 * character saved first, also lingering and reconnecting ones), joins refused with 4010 while
 * closed and accepted again after a cancel. A fake monitor stands in for the database poll; the
 * windows are a few seconds long (real time).
 */
import { type AuthContext, CloseCode, matchMaker } from '@colyseus/core';
import {
  type CombatEventsMessage,
  ERROR_CODES,
  type MobStateView,
  PROTOCOL_VERSION,
  type SelfMessage,
  SERVER_NOTICE_KEYS,
  type ServerNoticeMessage,
  ZONE_ROOM_NAME,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { combatContent, COMBAT_ZONE, testDeps, WEAK_MOB, WEAK_MOB_AT } from './fixtures';
import {
  counterValue,
  eventually,
  FakeMaintenanceMonitor,
  histogramCount,
  joinAs,
  leftWith,
  mobsOf,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
  stateOf,
} from './support-room';

const ZONE = COMBAT_ZONE.id;
const TOWN = COMBAT_ZONE.spawn_point;
const RECONNECT_WINDOW_S = 30;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let harness: RoomHarness;
let monitor: FakeMaintenanceMonitor;

beforeAll(async () => {
  monitor = new FakeMaintenanceMonitor();
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE,
      content: combatContent(),
      maintenance: monitor,
      maintenanceDrainTimeoutS: 3,
      reconnectWindowS: RECONNECT_WINDOW_S,
    }),
  );
});
afterEach(async () => {
  monitor.set(null);
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

type Joined = Player & { self: number; character: CharacterRecord };
let names = 0;

async function joinAt(x: number, z: number): Promise<Joined> {
  names += 1;
  const character = harness.characters.add({ name: `Udrzba${names}`, zoneId: ZONE, x, z });
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, character };
}

const notices = (player: Player) => player.log.all<ServerNoticeMessage>('server_notice');
const shutdownSaves = () =>
  counterValue(harness.deps.metrics.characterSaves, { trigger: 'shutdown', result: 'ok' });
const leftWorldSaves = (character: CharacterRecord) =>
  harness.characters.savesOf(character.id).filter((s) => s.leftWorld);

/** Message types in arrival order (only the given types). */
function order(player: Player, types: readonly string[]): string[] {
  return player.log.messages
    .filter((m) => types.includes(String(m.type)))
    .map((m) => String(m.type));
}

describe('ZoneRoom announced maintenance', () => {
  it('cancel before T removes the countdown and keeps everyone connected', async () => {
    const player = await joinAt(TOWN.x, TOWN.z);
    monitor.open(Date.now() + 120_000, 'fix');
    await eventually(() =>
      expect(notices(player)[0]).toMatchObject({
        kind: 'scheduled',
        i18nKey: SERVER_NOTICE_KEYS.scheduledMinutes,
        params: { minutes: 2 },
        reason: 'fix',
      }),
    );
    monitor.set(null);
    await eventually(() => expect(notices(player).at(-1)).toMatchObject({ kind: 'cancelled' }));
    await sleep(200);
    expect(player.room.connection.isOpen).toBe(true);
    await player.room.leave();
  });

  it('a cancel during a dropped connection reaches the player with the reconnection', async () => {
    const player = await joinAt(TOWN.x, TOWN.z);
    const { reconnection, connection } = player.room;
    Object.assign(reconnection, { enabled: true, minUptime: 0, minDelay: 500 });
    monitor.open(Date.now() + 120_000);
    await eventually(() => expect(notices(player)).toHaveLength(1));
    connection.close(4010);
    await sleep(200);
    monitor.set(null);
    await eventually(() => expect(player.log.all('self')).toHaveLength(2), 5000);
    await eventually(() =>
      expect(notices(player).map(({ kind }) => kind)).toEqual(['scheduled', 'cancelled']),
    );
    await player.room.leave();
  });

  it('counts down, closes at T, refuses joins with 4010 and reopens on cancel', async () => {
    const a = await joinAt(TOWN.x, TOWN.z);
    const savesBefore = await shutdownSaves();
    const shutdownAt = Date.now() + 3600;
    monitor.open(shutdownAt, 'update');
    await eventually(() =>
      expect(notices(a)[0]).toMatchObject({
        kind: 'scheduled',
        i18nKey: SERVER_NOTICE_KEYS.scheduledSeconds,
        shutdownAt,
        reason: 'update',
      }),
    );
    expect(notices(a)[0]!.remainingMs).toBeLessThanOrEqual(3600);

    // A join during the countdown gets the notice right after `welcome`.
    const b = await joinAt(TOWN.x + 2, TOWN.z);
    expect(order(b, ['welcome', 'server_notice']).slice(0, 2)).toEqual([
      'welcome',
      'server_notice',
    ]);
    expect(notices(b)[0]).toMatchObject({ kind: 'scheduled', shutdownAt });

    // Saved state is recorded before the `error` arrives.
    const savedAtError: number[] = [];
    // (A typed handler replaces the log's `*` handler for that type: record it there too.)
    a.room.onMessage('error', (payload: unknown) => {
      savedAtError.push(leftWorldSaves(a.character).length);
      a.log.messages.push({ type: 'error', payload });
    });
    const [leftA, leftB] = [leftWith(a.room), leftWith(b.room)];
    expect(await leftA).toBe(CloseCode.CONSENTED);
    expect(await leftB).toBe(CloseCode.CONSENTED);
    expect(Date.now()).toBeGreaterThanOrEqual(shutdownAt);

    // Reminders of the last seconds (T-3, T-2, T-1), then closing, then error 4010.
    const kinds = notices(a).map((n) => n.kind);
    expect(kinds.filter((k) => k === 'scheduled').length).toBeGreaterThanOrEqual(3);
    expect(kinds.at(-1)).toBe('closing');
    expect(notices(a).at(-1)).toMatchObject({ i18nKey: SERVER_NOTICE_KEYS.closing, shutdownAt });
    expect(order(a, ['server_notice', 'error']).slice(-2)).toEqual(['server_notice', 'error']);
    expect(a.log.all('error').at(-1)).toEqual(ERROR_CODES.maintenance);
    expect(b.log.all('error').at(-1)).toEqual(ERROR_CODES.maintenance);
    expect(savedAtError).toEqual([1]);
    expect(leftWorldSaves(b.character)).toHaveLength(1);
    expect(await shutdownSaves()).toBe(savesBefore + 2);

    // Closed: a join is refused with 4010 and counted.
    const refusedBefore = await counterValue(harness.deps.metrics.zoneJoins, {
      result: 'maintenance',
    });
    const record = harness.characters.records.get(a.character.id)!;
    await expect(joinAs(harness, record)).rejects.toMatchObject({
      code: ERROR_CODES.maintenance.code,
    });
    expect(await counterValue(harness.deps.metrics.zoneJoins, { result: 'maintenance' })).toBe(
      refusedBefore + 1,
    );
    expect(await histogramCount(harness.deps.metrics.maintenanceDrainDuration)).toBe(1);

    // Cancel after T: the zone opens again and the character comes back where it was saved.
    monitor.set(null);
    let again: Player | null = null;
    await eventually(async () => {
      again = await joinAs(harness, harness.characters.records.get(a.character.id)!);
    });
    const self = await again!.log.next<SelfMessage>('self');
    await eventually(() =>
      expect(playerOf(again!.room, self.entityId)).toMatchObject({ dead: false }),
    );
    expect(notices(again!)).toEqual([]);
    await again!.room.leave();
  });

  it('a join whose seat was reserved before T but whose websocket arrives after it gets 4010', async () => {
    // Keeps the room alive through the drain.
    const live = await joinAt(TOWN.x, TOWN.z);
    const character = harness.characters.add({ name: 'Opozdilec', zoneId: ZONE, ...TOWN });
    // Matchmaking (static onAuth + seat reservation) passes while the zone is still open.
    const reservation = await matchMaker.joinOrCreate(
      ZONE_ROOM_NAME,
      {
        protocolVersion: PROTOCOL_VERSION,
        accessToken: harness.tokens.issue(character.accountId),
        characterId: character.id,
      },
      {} as AuthContext,
    );
    const left = leftWith(live.room);
    monitor.open(Date.now() + 300);
    expect(await left).toBe(CloseCode.CONSENTED);

    // The websocket reaches onJoin after the drain: the SDK sees the refusal itself (a protocol
    // ERROR frame), not a bare close during the join (which the client would show as
    // "disconnected" until its next attempt).
    await expect(harness.colyseus.sdk.consumeSeatReservation(reservation)).rejects.toMatchObject({
      code: ERROR_CODES.maintenance.code,
      message: ERROR_CODES.maintenance.i18nKey,
    });
    // The refused join never entered the world and was not saved.
    expect(leftWorldSaves(character)).toHaveLength(0);
  });

  it('saves a character lingering in combat and one waiting for reconnection', async () => {
    // Fighter: attacks the weak mob, then leaves in combat (linger).
    const fighter = await joinAt(WEAK_MOB_AT.x + 2, WEAK_MOB_AT.z);
    let mob: MobStateView | undefined;
    await eventually(() => {
      mob = mobsOf(fighter.room).find((m) => m.templateId === WEAK_MOB.id && !m.dead);
      expect(mob).toBeDefined();
    });
    fighter.room.send('attack', { entityId: mob!.id, seq: 1 });
    await eventually(
      () =>
        expect(
          fighter.log.all<CombatEventsMessage>('combat_events').flatMap((m) => m.events),
        ).toContainEqual(expect.objectContaining({ src: fighter.self })),
      8000,
    );
    // Dropper: its socket drops without consent (the room waits for a reconnection).
    const dropper = await joinAt(TOWN.x, TOWN.z + 3);
    const live = await joinAt(TOWN.x, TOWN.z);
    await eventually(() => expect(stateOf(live.room).playerCount).toBe(3));
    await fighter.room.leave();
    const token = dropper.room.reconnectionToken;
    void dropper.room.leave(false);
    await sleep(300);
    // Both are still in the world (linger, reconnection window of 30 s).
    expect(stateOf(live.room).playerCount).toBe(3);

    const savesBefore = await shutdownSaves();
    const left = leftWith(live.room);
    monitor.open(Date.now() + 1500);
    expect(await left).toBe(CloseCode.CONSENTED);
    for (const joined of [fighter, dropper, live]) {
      expect(leftWorldSaves(joined.character)).toHaveLength(1);
    }
    expect(await shutdownSaves()).toBe(savesBefore + 3);
    // The pending reconnection was ended by the drain.
    await expect(harness.colyseus.sdk.reconnect(token)).rejects.toBeDefined();
  });
});
