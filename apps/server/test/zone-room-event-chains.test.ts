/**
 * R2.3: a chain of events through the zone room with real sockets, transactions and the row of the chain (docs/modules/events.md,
 * "Řetěz na serveru"): the fires go out by `quest_use`, and whatever the database, the network or the maintenance does at the moment a
 * step is decided, everybody has the reward once: one claim and one row of the ledger.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  ERROR_CODES,
  type EventAftermathMessage,
  type EventRewardMessage,
  type EventStateMessage,
} from '@ronnage/protocol';
import {
  TEST_CHAIN_FIRE,
  TEST_CHAIN_ID,
  testChainPlaces,
  withTestChain,
} from '@ronnage/sim/testing';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { inventoryRulesOf } from '../src/inventory';
import {
  createMemoryEventRepository,
  type MemoryEventRepository,
} from '../src/persistence/memory-events';
import {
  createMemoryInventoryRepository,
  type MemoryInventoryRepository,
} from '../src/persistence/memory-inventory';
import {
  createMemoryModerationRepository,
  type MemoryModerationRepository,
} from '../src/persistence/memory-moderation';
import { testDeps } from './fixtures';
import { EVENT_ZONE, eventsTestContent } from './support-events';
import {
  eventually,
  FakeMaintenanceMonitor,
  INV_ITEMS,
  joinAs,
  MessageLog,
  type Player,
  type RoomHarness,
  startRoomServer,
  withInventoryContent,
} from './support-room';

const PLACES = testChainPlaces();
const REWARD = { xp: 100, sp: 10, currency: 50 };

/** The chain with short waits; every step surely draws an axe, so a full bag has something to refuse. */
const CONTENT = ((): ContentBundle => {
  const content = withTestChain(withInventoryContent(eventsTestContent()), EVENT_ZONE.id);
  const chains = content.events!.chains!.map((chain) => ({
    ...chain,
    ...(chain.presence && { presence: { ...chain.presence, stay_s: 1 } }),
    result_s: 1,
    steps: Object.fromEntries(
      Object.entries(chain.steps).map(([id, step]) => [
        id,
        {
          ...step,
          announce_s: 0,
          reward: {
            ...step.reward,
            item_chance: 1,
            items: [{ item: INV_ITEMS.axe, weight: 1, qty: 1 }],
          },
          ...(step.kind === 'douse' && {
            object: { ...step.object, points: step.object.points.slice(0, 1), use_s: 0.3 },
            relief: undefined,
          }),
          ...(step.kind === 'hunt' && { duration_s: 60 }),
        },
      ]),
    ),
  }));
  return {
    ...content,
    events: {
      ...content.events!,
      chains: chains,
      xp_boost: { ...content.events!.xp_boost, windows: [] },
    },
    // Only the rules of the channel.
    quests: {
      rules: {
        max_active: 4,
        credit_min_share: 0.1,
        credit_radius_m: 60,
        use_radius_m: 3,
        use_s: 2,
        trivial_levels: 5,
        soon_levels: 2,
        turn_in_wait_s: 3,
        daily: { timezone: 'Europe/Prague', reset_at: '04:00', max_per_day: 2 },
      },
      chapters: [],
      quests: [],
      boards: [],
      objects: [],
    },
  };
})();

let harness: RoomHarness;
let moderation: MemoryModerationRepository;
let inventory: MemoryInventoryRepository;
let stored: MemoryEventRepository;
let monitor: FakeMaintenanceMonitor;
/** The next reward is stored, but the server hears of a failure. */
let losesAnswer = false;
/** What the database does with the row of a chain. */
let onSave: (step: string | null) => Promise<void> = () => Promise.resolve();

beforeAll(async () => {
  moderation = createMemoryModerationRepository();
  inventory = createMemoryInventoryRepository(inventoryRulesOf(CONTENT));
  stored = createMemoryEventRepository();
  monitor = new FakeMaintenanceMonitor();
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: EVENT_ZONE.id,
      content: CONTENT,
      moderation,
      inventory: {
        ...inventory,
        apply: async (input) => {
          const result = await inventory.apply(input);
          if (!losesAnswer || input.reason !== 'event_reward') return result;
          losesAnswer = false;
          return { ok: false, reason: 'db_error', detail: 'the answer was lost' };
        },
      },
      events: {
        ...stored,
        saveChain: async (row, now) => {
          await onSave(row.step);
          return stored.saveChain(row, now);
        },
      },
      maintenance: monitor,
      maintenanceDrainTimeoutS: 5,
      eventsPollIntervalS: 1,
      reconnectWindowS: 10,
    }),
  );
});
afterEach(async () => {
  monitor.set(null);
  onSave = () => Promise.resolve();
  inventory.setApplyDelayMs(0);
  await harness.colyseus.cleanup();
  // The next room begins with a chain that never ran.
  const over = new Date(Date.now() - 1);
  const row = { zoneId: EVENT_ZONE.id, chainId: TEST_CHAIN_ID, step: null, aftermath: null };
  await stored.saveChain({ ...row, nextAt: over }, over);
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let counter = 0;
const heroRecord = (): CharacterRecord =>
  harness.characters.add({
    name: `Hasic${String.fromCharCode(97 + counter++)}`,
    zoneId: EVENT_ZONE.id,
    level: 5,
    ...PLACES.fires[0]!,
  });

async function join(record: CharacterRecord): Promise<Player> {
  const player = await joinAs(harness, record);
  await player.log.next('self');
  return player;
}
const stepsOf = ({ log }: Player) =>
  log
    .all<EventStateMessage>('event_state')
    .filter(({ kind }) => kind === 'chain')
    .map(({ step, phase }) => `${step}:${phase}`);
/** Joins, waits until the fires burn and puts the only one out. */
async function douse(record: CharacterRecord): Promise<Player> {
  const player = await join(record);
  await eventually(() => expect(stepsOf(player)).toContain('smoke:running'), 8000);
  player.room.send('quest_use', { objectId: TEST_CHAIN_FIRE });
  await eventually(() => expect(stepsOf(player)).toContain('smoke:success'), 4000);
  return player;
}
/** Money and claims the database holds for the rewards of a character. */
const paid = (id: string) => ({
  money: inventory.ledger
    .filter((row) => row.characterId === id && row.reason === 'event_reward')
    .map((row) => row.currencyDelta)
    .filter((delta) => delta !== 0),
  claims: [...inventory.lootKeys].filter(
    (key) => key.startsWith('event:') && key.endsWith(`:${id}`),
  ).length,
});
const ONCE = { money: [REWARD.currency], claims: 1 };
const rewardsOf = ({ log }: Player) => log.all<EventRewardMessage>('event_reward');
const rowOf = async () => (await stored.chains(EVENT_ZONE.id))[0];

vi.setConfig({ testTimeout: 30_000 });

it('the row fails once: the second try answers, the reward comes once', async () => {
  const hero = heroRecord();
  let fails = 1;
  onSave = (step) =>
    step === 'trail' && fails-- > 0 ? Promise.reject(new Error('db down')) : Promise.resolve();
  const player = await douse(hero);
  await eventually(() => expect(rewardsOf(player)).toHaveLength(1), 5000);
  expect(rewardsOf(player)[0]).toMatchObject({ id: TEST_CHAIN_ID, ...REWARD });
  expect((await rowOf())?.step).toBe('trail');
  await eventually(() => expect(stepsOf(player)).toContain('trail:running'));
  expect(paid(hero.id)).toEqual(ONCE);
});

it('a full bag and a lost answer of the reward: money once, the piece is given up', async () => {
  const hero = heroRecord();
  await inventory.load(
    hero.id,
    Array.from({ length: CONTENT.balance.inventory.slots }, (_, i) => ({
      op: 'create' as const,
      itemId: INV_ITEMS.axe,
      qty: 1,
      slot: `bag:${i}` as const,
    })),
  );
  const player = await join(hero);
  await eventually(() => expect(stepsOf(player)).toContain('smoke:running'), 8000);
  losesAnswer = true;
  player.room.send('quest_use', { objectId: TEST_CHAIN_FIRE });
  await eventually(() => expect(rewardsOf(player)).toHaveLength(1), 9000);
  expect(rewardsOf(player)[0]).toMatchObject({ ...REWARD, items: [], itemsForfeited: true });
  expect(paid(hero.id)).toEqual(ONCE);
});

it('the socket drops while a step is decided: the same character has its reward once and the running step', async () => {
  const hero = heroRecord();
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  onSave = (step) => (step === 'trail' ? gate : Promise.resolve());
  const player = await douse(hero);
  const token = player.room.reconnectionToken;
  player.room.reconnection.enabled = false;
  void player.room.leave(false);
  await sleep(300);
  release();
  await eventually(() => expect(paid(hero.id)).toEqual(ONCE), 4000);
  await sleep(300);
  const room = await harness.colyseus.sdk.reconnect(token);
  room.reconnection.enabled = false;
  const back = { room, log: new MessageLog(room) };
  await eventually(() => expect(rewardsOf(back)).toHaveLength(1));
  await eventually(() => expect(stepsOf(back).at(-1)).toMatch(/^trail:/), 5000);
  expect(rewardsOf(player)).toEqual([]);
  expect(paid(hero.id)).toEqual(ONCE);
});

it('two leave in the middle: the step goes on without them, whoever comes back is paid once', async () => {
  const [hero, other] = [heroRecord(), heroRecord()];
  const friend = await join(other);
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  onSave = (step) => (step === 'trail' ? gate : Promise.resolve());
  const player = await douse(hero);
  await Promise.all([player.room.leave(), friend.room.leave()]);
  await sleep(300);
  release();
  await sleep(500);
  expect(paid(hero.id).claims).toBe(0);
  const back = await join(hero);
  await eventually(() => expect(rewardsOf(back)).toHaveLength(1), 4000);
  expect(paid(hero.id)).toEqual(ONCE);
  expect(paid(other.id)).toEqual({ money: [], claims: 0 });
});

it('the maintenance comes between the decision and the answer: nobody is paid twice, the next step waits in its row', async () => {
  const hero = heroRecord();
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  onSave = (step) => (step === 'trail' ? gate : Promise.resolve());
  const player = await douse(hero);
  monitor.open(Date.now() + 50, 'update');
  await sleep(600);
  release();
  const error = await player.log.next<{ code: number }>('error', 1, 8000);
  expect(error.code).toBe(ERROR_CODES.maintenance.code);
  expect((await rowOf())?.step).toBe('trail');
  // Cancelled: the same room goes on, the reward waited for its owner.
  monitor.set(null);
  let back: Player | null = null;
  await eventually(async () => {
    back = await join(hero);
  }, 5000);
  await eventually(() => expect(rewardsOf(back!)).toHaveLength(1), 4000);
  await eventually(() => expect(stepsOf(back!)).toContain('trail:running'), 8000);
  expect(paid(hero.id)).toEqual(ONCE);
  expect(back!.log.all<EventAftermathMessage>('event_aftermath')).toEqual([]);
});

/** What a client shows: the last word it heard, over both connections of the same seat. */
const shownBy = (...players: Player[]) => {
  const last = <T>(type: string, of: (message: T) => boolean = () => true) =>
    players.flatMap(({ log }) => log.all<T>(type).filter(of)).at(-1);
  return {
    aftermath: last<EventAftermathMessage>('event_aftermath')?.aftermath,
    step: last<EventStateMessage>('event_state', ({ kind }) => kind === 'chain')?.phase,
  };
};
async function away(player: Player, ms: number): Promise<Player> {
  const token = player.room.reconnectionToken;
  player.room.reconnection.enabled = false;
  void player.room.leave(false);
  await sleep(ms);
  const room = await harness.colyseus.sdk.reconnect(token);
  room.reconnection.enabled = false;
  const back = { room, log: new MessageLog(room) };
  await back.log.next('self');
  await sleep(200);
  return back;
}

it('an aftermath that ended while the socket was gone does not stay on the screen', async () => {
  const now = Date.now();
  await stored.saveChain(
    {
      zoneId: EVENT_ZONE.id,
      chainId: TEST_CHAIN_ID,
      step: null,
      aftermath: { id: 'quiet', until: new Date(now + 1500) },
      nextAt: new Date(now + 60_000),
    },
    new Date(now),
  );
  const player = await join(heroRecord());
  await eventually(() => expect(shownBy(player).aftermath).toBe('quiet'));
  const back = await away(player, 2000);
  expect(shownBy(player, back)).toEqual({ aftermath: null, step: undefined });
});

it('nor a step: the staff ended it meanwhile', async () => {
  const [hero, admin] = [heroRecord(), heroRecord()];
  moderation.setRole(admin.accountId, 'gm');
  const [player, staff] = [await join(hero), await join(admin)];
  await eventually(() => expect(shownBy(player).step).toBe('running'), 8000);
  const coming = away(player, 1000);
  await sleep(300);
  staff.room.send('gm_command', { cmd: 'event_stop' });
  const back = await coming;
  expect(shownBy(player, back)).toEqual({ aftermath: null, step: 'ended' });
});
