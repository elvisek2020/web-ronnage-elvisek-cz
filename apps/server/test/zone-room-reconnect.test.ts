import { ERROR_CODES, type SelfMessage } from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { testDeps } from './fixtures';
import {
  counterValue,
  eventually,
  joinAs,
  near,
  playersOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';

/** Short windows keep the tests fast; the defaults (20 s / 60 s) live in config.ts. */
const RECONNECT_WINDOW_S = 1;
const AUTOSAVE_INTERVAL_S = 0.2;

let harness: RoomHarness;

beforeAll(async () => {
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      reconnectWindowS: RECONNECT_WINDOW_S,
      autosaveIntervalS: AUTOSAVE_INTERVAL_S,
    }),
  );
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const leaveSaves = (characterId: string) =>
  harness.characters.savesOf(characterId).filter((save) => save.leftWorld);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('ZoneRoom autosave', () => {
  it('saves present characters periodically and chains versions into the leave save', async () => {
    const a = harness.characters.add({ name: 'Alfa', x: 5, z: 6, version: 3 });
    const pa = await joinAs(harness, a);
    await pa.log.next('self');

    await eventually(() => expect(harness.characters.savesOf(a.id).length).toBeGreaterThan(1));
    const autosaves = harness.characters.savesOf(a.id);
    expect(autosaves[0]).toMatchObject({ x: 5, z: 6, leftWorld: false, expectedVersion: 3 });
    expect(autosaves[1]).toMatchObject({ leftWorld: false, expectedVersion: 4 });

    await pa.room.leave();
    await eventually(() => expect(leaveSaves(a.id)).toHaveLength(1));
    const all = harness.characters.savesOf(a.id);
    const versions = all.map((save) => save.expectedVersion);
    expect(versions).toEqual(versions.map((_, i) => 3 + i));
    expect(harness.characters.records.get(a.id)?.version).toBe(3 + all.length);
    expect(await counterValue(harness.deps.metrics.characterSaves, { result: 'conflict' })).toBe(0);
  });
});

describe('ZoneRoom reconnection', () => {
  it('keeps the character in the world while the client reconnects', async () => {
    const a = harness.characters.add({ name: 'Alfa' });
    const b = harness.characters.add({ name: 'Beta' });
    const observer = await joinAs(harness, b);
    const pa = await joinAs(harness, a);
    const self = await pa.log.next<SelfMessage>('self');
    await eventually(() => expect(playersOf(observer.room)).toHaveLength(2));
    const reconnectsBefore = await counterValue(harness.deps.metrics.reconnects);

    pa.room.reconnection.enabled = true;
    pa.room.reconnection.minUptime = 0;
    const reconnected = new Promise<void>((resolve) => pa.room.onReconnect(() => resolve()));
    void pa.room.leave(false); // drop without consent: the SDK reconnects on its own
    await reconnected;

    const again = await pa.log.next<SelfMessage>('self', 2);
    expect(again.entityId).toBe(self.entityId);
    expect(await counterValue(harness.deps.metrics.reconnects)).toBe(reconnectsBefore + 1);
    expect(playersOf(observer.room).map((p) => p.name)).toEqual(['Alfa', 'Beta']);
    expect(leaveSaves(a.id)).toEqual([]);

    // The reconnected client owns the character: a consented leave despawns it.
    await pa.room.leave();
    await eventually(() => expect(playersOf(observer.room).map((p) => p.name)).toEqual(['Beta']));
    await eventually(() => expect(leaveSaves(a.id)).toHaveLength(1));
    await observer.room.leave();
  });

  it('removes the character once the reconnection window expires', async () => {
    const a = harness.characters.add({ name: 'Alfa' });
    const b = harness.characters.add({ name: 'Beta' });
    const observer = await joinAs(harness, b);
    const pa = await joinAs(harness, a);
    await pa.log.next('self');
    await eventually(() => expect(playersOf(observer.room)).toHaveLength(2));

    void pa.room.leave(false); // auto-reconnect is disabled by joinAs
    await sleep(RECONNECT_WINDOW_S * 500);
    expect(playersOf(observer.room)).toHaveLength(2);
    await eventually(
      () => expect(playersOf(observer.room).map((p) => p.name)).toEqual(['Beta']),
      RECONNECT_WINDOW_S * 1000 + 2000,
    );
    await eventually(() => expect(leaveSaves(a.id)).toHaveLength(1));
    await observer.room.leave();
  });

  it('lets a new login take over a character that waits for reconnection', async () => {
    const a = harness.characters.add({ name: 'Alfa' });
    const b = harness.characters.add({ name: 'Beta' });
    const observer = await joinAs(harness, b);
    const first = await joinAs(harness, a);
    const firstSelf = await first.log.next<SelfMessage>('self');
    await eventually(() => expect(playersOf(observer.room)).toHaveLength(2));

    void first.room.leave(false);
    await sleep(100);
    const second = await joinAs(harness, a);
    const secondSelf = await second.log.next<SelfMessage>('self');
    expect(secondSelf.entityId).toBe(firstSelf.entityId);
    expect(first.log.all('error')).not.toContainEqual(ERROR_CODES.kicked_duplicate_login);

    // Past the old window: the rejected reconnection must not despawn or save the character.
    await sleep(RECONNECT_WINDOW_S * 1000 + 300);
    expect(playersOf(observer.room).map((p) => p.name)).toEqual(['Alfa', 'Beta']);
    expect(leaveSaves(a.id)).toEqual([]);

    await second.room.leave();
    await eventually(() => expect(leaveSaves(a.id)).toHaveLength(1));
    await observer.room.leave();
  });

  it('refuses the automatic rejoin of a superseded connection: the newer session stays', async () => {
    const a = harness.characters.add({ name: 'Alfa' });
    const b = harness.characters.add({ name: 'Beta' });
    const observer = await joinAs(harness, b);
    const first = await joinAs(harness, a);
    const firstSelf = await first.log.next<SelfMessage>('self');
    await eventually(() => expect(playersOf(observer.room)).toHaveLength(2));

    // The first device drops, a second one takes over while it waits for reconnection.
    void first.room.leave(false);
    await sleep(100);
    const second = await joinAs(harness, a);
    await second.log.next<SelfMessage>('self');
    const duplicatesBefore = await counterValue(harness.deps.metrics.zoneJoins, {
      result: 'duplicate',
    });

    // The first device comes back online: its client rejoins automatically (resume).
    await expect(joinAs(harness, a, { resume: true })).rejects.toMatchObject({
      code: ERROR_CODES.kicked_duplicate_login.code,
      message: ERROR_CODES.kicked_duplicate_login.i18nKey,
    });
    expect(await counterValue(harness.deps.metrics.zoneJoins, { result: 'duplicate' })).toBe(
      duplicatesBefore + 1,
    );
    await sleep(200);
    expect(second.room.connection.isOpen).toBe(true);
    expect(second.log.all('error')).toEqual([]);
    expect(playersOf(observer.room).map((p) => [p.name, p.id])).toEqual([
      ['Alfa', firstSelf.entityId],
      ['Beta', expect.any(Number)],
    ]);

    // An explicit join (user action) still takes over.
    const third = await joinAs(harness, a);
    await expect(second.log.next('error')).resolves.toEqual(ERROR_CODES.kicked_duplicate_login);
    await third.log.next<SelfMessage>('self');
    await third.room.leave();
    await eventually(() => expect(leaveSaves(a.id)).toHaveLength(1));
    await observer.room.leave();
  });

  it('lets an automatic rejoin claim a character whose holder is itself dropped', async () => {
    const a = harness.characters.add({ name: 'Alfa' });
    const first = await joinAs(harness, a);
    const firstSelf = await first.log.next<SelfMessage>('self');
    void first.room.leave(false); // waits for reconnection, nobody plays it live
    await sleep(100);

    const resumed = await joinAs(harness, a, { resume: true });
    const self = await resumed.log.next<SelfMessage>('self');
    expect(self.entityId).toBe(firstSelf.entityId);
    await resumed.room.leave();
    await eventually(() => expect(leaveSaves(a.id)).toHaveLength(1));
  });

  it('spawns an automatic rejoin normally when the character is not in the world', async () => {
    const a = harness.characters.add({ name: 'Alfa', x: 7, z: 8 });
    const resumed = await joinAs(harness, a, { resume: true });
    await resumed.log.next<SelfMessage>('self');
    await eventually(() =>
      expect(playersOf(resumed.room)).toMatchObject([{ x: near(7), z: near(8) }]),
    );
    await resumed.room.leave();
  });
});
