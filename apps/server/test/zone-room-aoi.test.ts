import type { PathMessage, SelfMessage } from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ZoneRoom } from '../src/rooms/ZoneRoom';
import { OPEN_ZONE, testBalance, testDeps, zoneContent } from './fixtures';
import {
  counterValue,
  eventually,
  gaugeValue,
  joinAs,
  near,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
  stateOf,
  visibleNames,
} from './support-room';

/**
 * Area of interest through Colyseus StateViews (M2.md §6.2, §6.7). The open test zone is
 * 300 x 300 m without a map; AOI cells are 32 m, observers see the 3 x 3 cells around their own
 * (hysteresis 2 m). A high walking speed keeps the walks across cells short.
 */
const SPEED_MPS = 25;
const ZONE = OPEN_ZONE.id;
const RECONNECT_WINDOW_S = 2;
/** Tests with several walks of up to 70 m (~3 s each) need more than Vitest's default 5 s. */
const WALK_TEST_TIMEOUT_MS = 20_000;

let harness: RoomHarness;

beforeAll(async () => {
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE,
      content: zoneContent(OPEN_ZONE, { balance: testBalance({ player_speed_mps: SPEED_MPS }) }),
      reconnectWindowS: RECONNECT_WINDOW_S,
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

type Joined = Player & { self: number; characterId: string; accountId: string };

/** Joins a character placed at (x, z) and waits until it sees itself (self is always visible). */
async function joinAt(name: string, x: number, z: number): Promise<Joined> {
  const character = harness.characters.add({ name, zoneId: ZONE, x, z, heading: 0 });
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, characterId: character.id, accountId: character.accountId };
}

/** Walks `player` to (x, z) and waits until it stands there. */
async function walkTo(player: Joined, x: number, z: number, seq: number): Promise<void> {
  const paths = player.log.all('path').length;
  player.room.send('move_to', { x, z, seq });
  const path = await player.log.next<PathMessage>('path', paths + 1);
  expect(path.seq).toBe(seq);
  await eventually(
    () =>
      expect(playerOf(player.room, player.self)).toMatchObject({
        x: near(x),
        z: near(z),
        moving: false,
      }),
    5000,
  );
}

describe('ZoneRoom AOI', () => {
  it('hides players far apart from each other but counts them all', async () => {
    const a = await joinAt('Alfa', 30, 20);
    const b = await joinAt('Beta', 230, 220);
    await eventually(() => {
      expect(stateOf(a.room).playerCount).toBe(2);
      expect(stateOf(b.room).playerCount).toBe(2);
    });
    await sleep(300);
    expect(visibleNames(a.room)).toEqual(['Alfa']);
    expect(visibleNames(b.room)).toEqual(['Beta']);
    await Promise.all([a.room.leave(), b.room.leave()]);
  });

  it(
    'shows a player that walks into range and hides it again when it walks away',
    async () => {
      const metrics = harness.deps.metrics;
      const enteredBefore = await counterValue(metrics.aoiEvents, { kind: 'entered' });
      const leftBefore = await counterValue(metrics.aoiEvents, { kind: 'left' });

      // AOI cells x: Alfa in cell 0 ([0, 32)), Beta in cell 3 ([96, 128)): not neighbours.
      const a = await joinAt('Alfa', 30, 20);
      const b = await joinAt('Beta', 100, 20);
      await sleep(300);
      expect(visibleNames(a.room)).toEqual(['Alfa']);
      expect(visibleNames(b.room)).toEqual(['Beta']);

      // Beta walks into cell 1 (past the 2 m hysteresis): both see each other.
      await walkTo(b, 55, 20, 1);
      await eventually(() => {
        expect(visibleNames(a.room)).toEqual(['Alfa', 'Beta']);
        expect(visibleNames(b.room)).toEqual(['Alfa', 'Beta']);
      });
      expect(playerOf(a.room, b.self)).toMatchObject({ x: near(55), z: near(20), moving: false });

      // Back into cell 3: gone for Alfa (and Alfa for Beta), the total stays 2.
      await walkTo(b, 110, 20, 2);
      await eventually(() => {
        expect(visibleNames(a.room)).toEqual(['Alfa']);
        expect(visibleNames(b.room)).toEqual(['Beta']);
      });
      expect(stateOf(a.room).playerCount).toBe(2);
      expect(stateOf(b.room).playerCount).toBe(2);

      expect(await counterValue(metrics.aoiEvents, { kind: 'entered' })).toBeGreaterThan(
        enteredBefore + 2,
      );
      expect(await counterValue(metrics.aoiEvents, { kind: 'left' })).toBeGreaterThanOrEqual(
        leftBefore + 2,
      );
      expect(await gaugeValue(metrics.aoiCells, { zone: ZONE })).toBeGreaterThanOrEqual(2);
      await Promise.all([a.room.leave(), b.room.leave()]);
    },
    WALK_TEST_TIMEOUT_MS,
  );

  it('shows a walking neighbour moving and removes a leaving one', async () => {
    const a = await joinAt('Alfa', 40, 40);
    const b = await joinAt('Beta', 45, 45);
    await eventually(() => expect(visibleNames(a.room)).toEqual(['Alfa', 'Beta']));
    b.room.send('move_to', { x: 50, z: 45, seq: 1 });
    await eventually(() => expect(playerOf(a.room, b.self)?.moving).toBe(true));
    await eventually(() =>
      expect(playerOf(a.room, b.self)).toMatchObject({ x: near(50), moving: false }),
    );
    expect(a.log.all('path')).toEqual([]);

    await b.room.leave();
    await eventually(() => expect(visibleNames(a.room)).toEqual(['Alfa']));
    expect(stateOf(a.room).playerCount).toBe(1);
    await a.room.leave();
  });

  it(
    'gives a takeover connection the current visible set at once',
    async () => {
      const a = await joinAt('Alfa', 30, 30);
      const b = await joinAt('Beta', 35, 35);
      const c = await joinAt('Cyril', 250, 250);
      await eventually(() => expect(visibleNames(a.room)).toEqual(['Alfa', 'Beta']));

      const record = harness.characters.records.get(a.characterId)!;
      const second = await joinAs(harness, record);
      const self = await second.log.next<SelfMessage>('self');
      expect(self.entityId).toBe(a.self);
      await eventually(() => expect(visibleNames(second.room)).toEqual(['Alfa', 'Beta']));

      // The new connection's view keeps following AOI: Beta walking away disappears.
      await walkTo(b, 105, 35, 1);
      await eventually(() => expect(visibleNames(second.room)).toEqual(['Alfa']));
      expect(stateOf(second.room).playerCount).toBe(3);
      await Promise.all([second.room.leave(), b.room.leave(), c.room.leave()]);
    },
    WALK_TEST_TIMEOUT_MS,
  );

  it(
    'rebuilds the view of a reconnected client',
    async () => {
      const a = await joinAt('Alfa', 30, 30);
      const b = await joinAt('Beta', 35, 35);
      await eventually(() => expect(visibleNames(a.room)).toEqual(['Alfa', 'Beta']));

      const serverRoom = harness.colyseus.getRoomById<ZoneRoom>(a.room.roomId);
      const viewOf = () =>
        serverRoom.clients.find((client) => client.sessionId === a.room.sessionId)?.view;
      const viewBefore = viewOf();
      expect(viewBefore).toBeDefined();

      a.room.reconnection.enabled = true;
      a.room.reconnection.minUptime = 0;
      const reconnected = new Promise<void>((resolve) => a.room.onReconnect(() => resolve()));
      void a.room.leave(false); // drop without consent: the SDK reconnects on its own
      await reconnected;
      await a.log.next<SelfMessage>('self', 2);
      await eventually(() => expect(visibleNames(a.room)).toEqual(['Alfa', 'Beta']));
      // Colyseus 0.18 copies the old StateView onto the reconnected client; the room replaces it
      // with a fresh one built from `visibleTo`.
      expect(viewOf()).toBeDefined();
      expect(viewOf()).not.toBe(viewBefore);

      // Still mirrored after the reconnection: Beta leaves the AOI, then comes back.
      await walkTo(b, 105, 35, 1);
      await eventually(() => expect(visibleNames(a.room)).toEqual(['Alfa']));
      await walkTo(b, 40, 35, 2);
      await eventually(() => expect(visibleNames(a.room)).toEqual(['Alfa', 'Beta']));
      await Promise.all([a.room.leave(), b.room.leave()]);
    },
    WALK_TEST_TIMEOUT_MS,
  );
});
