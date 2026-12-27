/**
 * P1 (docs/milestones/T1.md §7.3): the find of the day over real connections, exactly once: a second look, a dropped connection, a database that
 * fails, two pages of one character, two characters of one account, and four o'clock in the morning. The stores outlive the server.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  type DiscoveriesMessage,
  type FindFoundMessage,
  type FindsMessage,
  type QuestRejectedMessage,
  type QuestUseStateMessage,
} from '@ronnage/protocol';
import { addFind, findPlaceOfDay } from '@ronnage/sim';
import { TEST_TIDE } from '@ronnage/sim/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { questDay } from '../src/characters/quest-day';
import type { CharacterRecord } from '../src/characters/types';
import {
  createMemoryDiscoveryRepository,
  type MemoryDiscoveryRepository,
} from '../src/persistence/memory-discoveries';
import { TEST_ZONE } from './fixtures';
import {
  createQuestDb,
  enterOpen,
  newQuester,
  QUEST_CONTENT,
  roomOf,
  simOf,
  startQuestServer,
  type QuestDb,
  type Quester,
} from './support-quests';
import { eventually, type RoomHarness } from './support-room';

const IDS = ['boot', 'gull', 'lid'];
/** All of them in reach of one another, so a test need not walk between two days. */
const PLACES = [
  { x: 57, z: 51 },
  { x: 57, z: 51.5 },
  { x: 57, z: 52 },
];
const CONTENT: ContentBundle = {
  ...QUEST_CONTENT,
  zones: {
    [TEST_ZONE.id]: {
      ...QUEST_CONTENT.zones[TEST_ZONE.id]!,
      tide: { ...TEST_TIDE, finds: { ids: IDS, places: PLACES, shelf: { x: 20, z: 20 } } },
    },
  },
};
const { daily } = QUEST_CONTENT.quests!.rules;

interface Db extends QuestDb {
  readonly discoveries: MemoryDiscoveryRepository;
}
const createDb = (): Db => ({
  ...createQuestDb(CONTENT),
  discoveries: createMemoryDiscoveryRepository(),
});

const servers: RoomHarness[] = [];
async function start(db: Db, autosaveIntervalS = 0): Promise<RoomHarness> {
  const { discoveries } = db;
  const deps = { content: CONTENT, discoveries, autosaveIntervalS, reconnectWindowS: 5 };
  const harness = await startQuestServer(db, deps);
  servers.push(harness);
  return harness;
}
async function stop(harness: RoomHarness): Promise<void> {
  servers.splice(servers.indexOf(harness), 1);
  await harness.colyseus.shutdown();
}
afterEach(async () => {
  while (servers[0]) await stop(servers[0]);
});

const placeOf = (nowMs: number) => findPlaceOfDay(questDay(nowMs, daily).day, PLACES.length);
const finds = (a: Quester) => a.log.all<FindsMessage>('finds');
const told = (a: Quester) => a.log.all<FindFoundMessage>('find_found').map(({ id }) => id);
const rejected = (a: Quester) =>
  a.log.all<QuestRejectedMessage>('quest_rejected').map(({ reason }) => reason);
const uses = (a: Quester) =>
  a.log.all<QuestUseStateMessage>('quest_use_state').map(({ reason }) => reason ?? 'began');
const stored = (db: Db, { id }: CharacterRecord) =>
  (db.discoveries.rows.get(`${id}|${TEST_ZONE.id}`) ?? [])
    .filter(({ kind }) => kind === 'find')
    .map(({ refId }) => refId);
const dig = (a: Quester) => a.room.send('quest_use', { objectId: 'tide_find' });
async function digUntilDone(a: Quester): Promise<void> {
  const before = uses(a).filter((reason) => reason === 'done').length;
  dig(a);
  await eventually(
    () => expect(uses(a).filter((reason) => reason === 'done')).toHaveLength(before + 1),
    5000,
  );
}

describe('a find of the ebb over real connections', () => {
  it('is told after the discoveries, dug out, stored, told, and gone for today', async () => {
    const db = createDb();
    const harness = await start(db);
    const a = await enterOpen(harness, await newQuester(db));
    const today = placeOf(Date.now());
    await eventually(() => expect(finds(a)).toEqual([{ found: [], place: today }]));
    const order = a.log.messages.map(({ type }) => type);
    expect(order.indexOf('finds')).toBe(order.indexOf('discoveries') + 1);

    await digUntilDone(a);
    await eventually(() => expect(finds(a).at(-1)).toEqual({ found: ['boot'], place: null }));
    expect(told(a)).toEqual(['boot']);
    expect(stored(db, a.character)).toEqual(['boot']);
    expect(a.log.all('discovery_found')).toEqual([]);
    dig(a);
    await eventually(() => expect(rejected(a)).toEqual(['not_needed']));

    // Another server, the same database: today's is not there again.
    await a.room.leave();
    await stop(harness);
    const b = await enterOpen(await start(db), a.character);
    await eventually(() => expect(finds(b)).toEqual([{ found: ['boot'], place: null }]));
    dig(b);
    await eventually(() => expect(rejected(b)).toEqual(['not_needed']));
    expect(stored(db, a.character)).toEqual(['boot']);
  });

  it('a connection that drops while he digs, or right after, neither loses nor doubles it', async () => {
    const db = createDb();
    const harness = await start(db);
    const a = await enterOpen(harness, await newQuester(db));
    dig(a);
    await eventually(() => expect(uses(a)).toEqual(['began']));
    a.room.reconnection.enabled = true;
    a.room.reconnection.minUptime = 0;
    const back = new Promise<void>((resolve) => a.room.onReconnect(() => resolve()));
    void a.room.leave(false);
    await back;
    // The room says again what goes on: the work ran on without a connection.
    await eventually(() => expect(finds(a).length).toBeGreaterThan(1));
    if (stored(db, a.character).length === 0 && uses(a).at(-1) !== 'began') dig(a);
    await eventually(() => expect(stored(db, a.character)).toEqual(['boot']));
    await eventually(() => expect(finds(a).at(-1)).toEqual({ found: ['boot'], place: null }));
    dig(a);
    await eventually(() => expect(rejected(a).at(-1)).toBe('not_needed'));
    expect(stored(db, a.character)).toEqual(['boot']);
  });

  it('the database fails: nobody is told before it is stored, and it is stored once', async () => {
    const db = createDb();
    const harness = await start(db, 1);
    const a = await enterOpen(harness, await newQuester(db));
    db.discoveries.failAdds = true;
    await digUntilDone(a);
    dig(a);
    await eventually(() => expect(rejected(a)).toEqual(['not_needed']));
    expect([told(a), stored(db, a.character)]).toEqual([[], []]);
    // It lies there no more, but nobody says „found“.
    expect(finds(a).at(-1)).toEqual({ found: ['boot'], place: null });

    // He leaves and comes back while it is still unsaved: the room remembers it.
    await a.room.leave();
    const b = await enterOpen(harness, a.character);
    await eventually(() => expect(finds(b)).toEqual([{ found: ['boot'], place: null }]));
    dig(b);
    await eventually(() => expect(rejected(b)).toEqual(['not_needed']));
    expect(told(b)).toEqual([]);

    db.discoveries.failAdds = false;
    await eventually(() => expect(told(b)).toEqual(['boot']), 4000);
    expect(stored(db, a.character)).toEqual(['boot']);
    await new Promise((resolve) => setTimeout(resolve, 1300));
    expect([told(b), stored(db, a.character)]).toEqual([['boot'], ['boot']]);
  });

  it('the database is slow: read before the write came through, back after it, and it is not there again', async () => {
    const db = createDb();
    const { discoveries } = db;
    const add = discoveries.add.bind(discoveries);
    const load = discoveries.load.bind(discoveries);
    let write = () => {};
    const slow = new Promise<void>((resolve) => (write = resolve));
    discoveries.add = (...row) => slow.then(() => add(...row));
    const harness = await start(db);
    const a = await enterOpen(harness, await newQuester(db));
    await digUntilDone(a);
    await a.room.leave();
    discoveries.load = async (...of) => {
      const rows = await load(...of);
      write();
      await new Promise((resolve) => setTimeout(resolve, 50));
      return rows;
    };
    const b = await enterOpen(harness, a.character);
    await eventually(() => expect(finds(b)).toEqual([{ found: ['boot'], place: null }]));
    dig(b);
    await eventually(() => expect(rejected(b)).toEqual(['not_needed']));
    expect(stored(db, a.character)).toEqual(['boot']);
  });

  it('two days without a database: both are kept, told in their order and stored on their own day', async () => {
    const db = createDb();
    const harness = await start(db, 1);
    const a = await enterOpen(harness, await newQuester(db));
    let atMs = Date.UTC(2027, 0, 10, 12);
    (roomOf(harness, a) as unknown as { now: () => number }).now = () => atMs;
    await eventually(() => expect(finds(a).at(-1)?.place).toBe(placeOf(atMs)), 5000);
    db.discoveries.failAdds = true;
    await digUntilDone(a);
    atMs += 86_400_000;
    const next = { found: ['boot'], place: placeOf(atMs) };
    await eventually(() => expect(finds(a).at(-1)).toEqual(next), 5000);
    await digUntilDone(a);
    expect(told(a)).toEqual([]);
    db.discoveries.failAdds = false;
    await eventually(() => expect(told(a)).toEqual(['boot', 'gull']), 4000);
    expect(finds(a).at(-1)).toEqual({ found: ['boot', 'gull'], place: null });
    const rows = db.discoveries.rows.get(`${a.character.id}|${TEST_ZONE.id}`)!;
    expect(rows.map((row) => questDay(row.foundAtMs!, daily).day)).toEqual([
      '2027-01-10',
      '2027-01-11',
    ]);
  });

  it('what is stored cannot be read: nothing lies there until it can, and then not the old one', async () => {
    const db = createDb();
    const harness = await start(db, 1);
    const character = await newQuester(db);
    await db.discoveries.add(character.id, TEST_ZONE.id, [
      { kind: 'find', refId: 'boot', foundAtMs: Date.now() - 1000 },
    ]);
    db.discoveries.failLoads = true;
    const a = await enterOpen(harness, character);
    await a.log.next<DiscoveriesMessage>('discoveries');
    dig(a);
    await eventually(() => expect(rejected(a)).toEqual(['unavailable']));
    expect(finds(a)).toEqual([]);
    db.discoveries.failLoads = false;
    await eventually(() => expect(finds(a)).toEqual([{ found: ['boot'], place: null }]), 4000);
    dig(a);
    await eventually(() => expect(rejected(a)).toEqual(['unavailable', 'not_needed']));
    expect(stored(db, character)).toEqual(['boot']);
  });

  it('two pages of one character: the second takes over, one find', async () => {
    const db = createDb();
    const harness = await start(db);
    const a = await enterOpen(harness, await newQuester(db));
    dig(a);
    await eventually(() => expect(uses(a)).toEqual(['began']));
    const b = await enterOpen(harness, a.character);
    dig(a);
    dig(b);
    await eventually(() => expect(stored(db, a.character)).toEqual(['boot']), 5000);
    await eventually(() => expect(finds(b).at(-1)).toEqual({ found: ['boot'], place: null }));
    expect(told(b)).toEqual(['boot']);
    expect(told(a)).toEqual([]);
  });

  it('two characters of one account have a collection each', async () => {
    const db = createDb();
    const harness = await start(db);
    const first = await newQuester(db);
    const second = await newQuester(db);
    Object.assign(second, { accountId: first.accountId });
    const [a, b] = [await enterOpen(harness, first), await enterOpen(harness, second)];
    await Promise.all([digUntilDone(a), digUntilDone(b)]);
    await eventually(() =>
      expect([stored(db, first), stored(db, second)]).toEqual([['boot'], ['boot']]),
    );
    expect([told(a), told(b)]).toEqual([['boot'], ['boot']]);
  });

  it('the day changes at four in the morning: the next one, and only then; the last one ends it', async () => {
    const db = createDb();
    const harness = await start(db);
    const a = await enterOpen(harness, await newQuester(db));
    const room = roomOf(harness, a) as unknown as { now: () => number };
    // A minute before the end of a day in winter: 03:59 in Prague.
    const evening = questDay(Date.UTC(2027, 0, 10, 12), daily).endsAtMs - 60_000;
    expect(new Date(evening).toISOString()).toBe('2027-01-11T02:59:00.000Z');
    let atMs = evening;
    room.now = () => atMs;
    await eventually(() => expect(finds(a).at(-1)?.place).toBe(placeOf(evening)), 5000);
    await digUntilDone(a);
    await eventually(() => expect(finds(a).at(-1)).toEqual({ found: ['boot'], place: null }));
    atMs += 59_999;
    dig(a);
    await eventually(() => expect(rejected(a)).toEqual(['not_needed']));

    for (const [index, id] of ['gull', 'lid'].entries()) {
      atMs = evening + 60_000 + index * 86_400_000;
      const found = IDS.slice(0, index + 1);
      await eventually(
        () => expect(finds(a).at(-1)).toEqual({ found, place: placeOf(atMs) }),
        5000,
      );
      await digUntilDone(a);
      await eventually(() => expect(told(a).at(-1)).toBe(id));
    }
    // All of them: the next day brings nothing more.
    const count = finds(a).length;
    atMs += 86_400_000;
    await eventually(() => expect(finds(a).length).toBeGreaterThan(count), 5000);
    expect(finds(a).at(-1)).toEqual({ found: IDS, place: null });
    expect(told(a)).toEqual(IDS);

    // The days the rows say are the days they were found on, also a second before four.
    const days = db.discoveries.rows
      .get(`${a.character.id}|${TEST_ZONE.id}`)!
      .map((row) => [row.refId, questDay(row.foundAtMs!, daily).day]);
    expect(Object.fromEntries(days)).toEqual({
      boot: '2027-01-10',
      gull: '2027-01-11',
      lid: '2027-01-12',
    });
  });

  it("dug out in the tick four o'clock struck in: the row says the day the simulation gave it for", async () => {
    const db = createDb();
    const harness = await start(db);
    const a = await enterOpen(harness, await newQuester(db));
    const { endsAtMs } = questDay(Date.UTC(2027, 6, 10, 12), daily);
    (roomOf(harness, a) as unknown as { now: () => number }).now = () => endsAtMs + 90;
    expect(addFind(simOf(harness, a), a.entity, 'boot', '2027-07-10')).toBe(true);
    await eventually(() => expect(told(a)).toEqual(['boot']));
    const [row] = db.discoveries.rows.get(`${a.character.id}|${TEST_ZONE.id}`)!;
    expect(questDay(row!.foundAtMs!, daily).day).toBe('2027-07-10');
  });
});
