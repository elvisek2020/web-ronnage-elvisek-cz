/**
 * M6.5 chests over real connections (ADR 0083, docs/modules/chest.md): message → sim → one InventoryService transaction → commit →
 * `inventory_delta`, then `chest_delta`; two characters of one account in the world at once; lost answers, lost connections and the
 * end of the zone. In-memory InventoryService; what PostgreSQL does is in chest.db.test.ts.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import type {
  ChestDeltaMessage,
  ChestOpenMessage,
  ChestRejectedMessage,
  InventoryDeltaMessage,
  InventoryMessage,
  NpcClosedMessage,
  SelfMessage,
} from '@ronnage/protocol';
import { type ChestKind, ledgerTotals, snapshotTotals, totalsEqual } from '@ronnage/shared';
import { TEST_TRADER_ID, withTestChests, withTestPeople } from '@ronnage/sim/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { inventoryRulesOf } from '../src/inventory';
import type { InventoryRepository } from '../src/inventory/types';
import {
  createMemoryInventoryRepository,
  type MemoryInventoryRepository,
} from '../src/persistence/memory-inventory';
import { TEST_ZONE, testContent, testDeps } from './fixtures';
import { BadDays, chestStorm } from './support-chest-storm';
import {
  counterValue,
  eventually,
  FakeMaintenanceMonitor,
  joinAs,
  type Player,
  type RoomHarness,
  startRoomServer,
} from './support-room';

const npcId = TEST_TRADER_ID;
const PELT = 'item.trade_pelt';
const MACE = 'item.trade_mace';

const BASE = withTestChests(withTestPeople(testContent(), TEST_ZONE.id));
const CONTENT: ContentBundle = {
  ...BASE,
  balance: { ...BASE.balance, inventory: { ...BASE.balance.inventory, slots: 40 } },
};

let harness: RoomHarness;
let monitor: FakeMaintenanceMonitor;
let stored: MemoryInventoryRepository;
/** The next transaction is written, but the room hears `db_error`. */
let loseAnswer = false;
/** The next readings wait for it. */
let readGate: Promise<void> | null = null;
const bad = new BadDays();

beforeAll(async () => {
  monitor = new FakeMaintenanceMonitor();
  harness = await startRoomServer(({ tokens, characters }) => {
    stored = createMemoryInventoryRepository(inventoryRulesOf(CONTENT), {
      accountOf: (id) => characters.records.get(id)?.accountId ?? id,
    });
    const inventory: InventoryRepository = {
      ...stored,
      async apply(input) {
        const result = await stored.apply(input);
        if (!loseAnswer) return result;
        loseAnswer = false;
        return { ok: false, reason: 'db_error' };
      },
      async openChests(characterId) {
        await readGate;
        return stored.openChests(characterId);
      },
    };
    const stormy = bad.over(inventory);
    return testDeps({
      tokens,
      characters,
      content: CONTENT,
      inventory: stormy,
      maintenance: monitor,
      maintenanceDrainTimeoutS: 5,
      reconnectWindowS: 5,
    });
  });
});
afterEach(async () => {
  monitor.set(null);
  stored.setApplyDelayMs(0);
  loseAnswer = false;
  readGate = null;
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Things by place, from `bag:0` on: `[itemId, qty]`. */
interface Owns {
  gold?: number;
  things?: ReadonlyArray<readonly [itemId: string, qty: number]>;
}
let names = 0;
/** A character beside the keeper, of level 6 unless said otherwise. */
async function character(
  { gold = 0, things = [] }: Owns = {},
  overrides: Partial<CharacterRecord> = {},
): Promise<CharacterRecord> {
  names += 1;
  const record = harness.characters.add({
    ...{ name: `Truhlar${names}`, x: 56, z: 50, level: 6 },
    ...overrides,
  });
  const ops = [
    ...things.map(([itemId, qty], n) => ({
      ...{ op: 'create' as const, itemId, qty },
      slot: `bag:${n}` as const,
    })),
    ...(gold > 0 ? [{ op: 'currency' as const, delta: gold }] : []),
  ];
  if (ops.length > 0) {
    const input = { characterId: record.id, reason: 'gm_grant', expectedRevision: 0, ops } as const;
    const granted = await stored.apply(input);
    if (!granted.ok) throw new Error(`grant failed: ${granted.reason}`);
  }
  return record;
}

type Mover = Player & { character: CharacterRecord; bag: InventoryMessage };
async function enter(record: CharacterRecord): Promise<Mover> {
  const player = await joinAs(harness, record);
  await player.log.next<SelfMessage>('self');
  const bag = await player.log.next<InventoryMessage>('inventory');
  return { ...player, character: record, bag };
}

/** Sends a message and waits for the next message of `type` after it. */
async function ask<T>(player: Player, message: string, payload: unknown, type: string): Promise<T> {
  const count = player.log.all(type).length + 1;
  player.room.send(message, payload);
  return player.log.next<T>(type, count);
}
/** Straight at the chest. */
const open = (player: Player) =>
  ask<ChestOpenMessage>(player, 'npc_interact', { npcId, seq: 1, open: 'chest' }, 'chest_open');
const line = (instanceId: string, qty = 1) => ({ instanceId, qty });
const idOf = ({ bag }: Mover, itemId: string) =>
  bag.items.find((item) => item.itemId === itemId)!.instanceId;
/** Types of the messages that matter here since `index`. */
const typesSince = (player: Player, index: number) =>
  player.log.messages
    .slice(index)
    .map(({ type }) => String(type))
    .filter((type) => /^(inventory|chest_|npc_)/.test(type));

/** Σ of the ledger = what lies there, for both sides of every character. */
function expectVerified(...characters: CharacterRecord[]): void {
  for (const { id } of characters) {
    const rows = stored.ledger.filter((row) => row.characterId === id && !row.chestId);
    const bag = stored.snapshotOf(id)!;
    expect(totalsEqual(ledgerTotals(rows), snapshotTotals(bag)), 'bag').toBe(true);
    for (const kind of ['own', 'shared'] as const) {
      const chest = stored.chestOf(id, kind);
      if (!chest) continue;
      const own = stored.ledger.filter((row) => row.chestId === chest.chestId);
      expect(totalsEqual(ledgerTotals(own), snapshotTotals(chest)), kind).toBe(true);
    }
  }
}

describe('ZoneRoom chests', () => {
  it('opens straight away without a word, and moves: the bag first, then the chest', async () => {
    const things = [
      [PELT, 5],
      [MACE, 1],
    ] as const;
    const a = await enter(await character({ gold: 50, things }));
    const opened = await open(a);
    const empty = { slots: 48, revision: 0, currency: 0, items: [] };
    expect(opened).toEqual({ npcId, own: empty, shared: empty, sharedPutLevel: 5 });
    expect(a.log.all('npc_dialogue')).toEqual([]);

    const flows = harness.deps.metrics.currencyFlow;
    const money = await counterValue(flows);
    const mark = a.log.messages.length;
    const [pelts, mace] = [idOf(a, PELT), idOf(a, MACE)];
    const put = { npcId, chest: 'shared', lines: [line(pelts, 3), line(mace)], gold: 20 };
    const delta = await ask<ChestDeltaMessage>(a, 'chest_put', put, 'chest_delta');
    expect(typesSince(a, mark)).toEqual(['inventory_delta', 'chest_delta']);
    expect(delta).toEqual({
      chest: 'shared',
      revision: 1,
      upserted: [
        { slot: 'chest:0', instanceId: expect.any(String) as unknown, itemId: PELT, qty: 3 },
        { slot: 'chest:1', instanceId: mace, itemId: MACE, qty: 1 },
      ],
      removed: [],
      currency: 20,
      mine: true,
    });
    const bagDelta = a.log.all<InventoryDeltaMessage>('inventory_delta').at(-1)!;
    expect(bagDelta).toMatchObject({
      ...{ revision: 2, reason: 'chest_put', currency: 30, removed: ['bag:1'] },
      upserted: [{ slot: 'bag:0', qty: 2 }],
    });
    expect(bagDelta).not.toHaveProperty('gained');

    const take = { npcId, chest: 'shared', lines: [line(mace)] };
    expect(await ask(a, 'chest_take', take, 'chest_delta')).toMatchObject({
      ...{ revision: 2, upserted: [], removed: ['chest:1'] },
    });
    const split = { npcId, chest: 'shared', from: 'chest:0', to: 'chest:9', qty: 1 };
    expect(await ask(a, 'chest_move', split, 'chest_delta')).toMatchObject({ revision: 3 });
    // The bag has nothing to say, but its revision goes on without a gap.
    expect(a.log.all<InventoryDeltaMessage>('inventory_delta').at(-1)).toMatchObject({
      ...{ revision: 4, reason: 'chest_move', upserted: [], removed: [] },
    });
    const sort = { npcId, chest: 'shared' };
    expect(await ask(a, 'chest_sort', sort, 'chest_delta')).toMatchObject({
      removed: ['chest:9'],
    });
    // A second one (one a second) has nothing to do and shows the chest.
    await sleep(1050);
    expect(await ask(a, 'chest_sort', sort, 'chest_open')).toMatchObject({
      shared: { revision: 4, items: [{ slot: 'chest:0', itemId: PELT, qty: 3 }] },
    });
    expectVerified(a.character);
    const rows = stored.ledger.filter(({ reason }) => reason.startsWith('chest_'));
    expect(new Set(rows.map(({ reason }) => reason))).toEqual(
      new Set(['chest_put', 'chest_take', 'chest_move']),
    );
    expect(rows.every(({ sourceRef }) => sourceRef === npcId)).toBe(true);

    // Money that only changed its place is no income and no sink.
    expect(await counterValue(flows)).toBe(money);
    const { chest } = harness.deps.metrics;
    expect(await counterValue(chest.moved, { chest: 'shared', direction: 'in' })).toBe(4);
    expect(await counterValue(chest.moved, { chest: 'shared', direction: 'out' })).toBe(1);
    expect(await counterValue(chest.opens)).toBeGreaterThan(0);
  });

  it('refuses in the words of the client: level, money, places, nothing open', async () => {
    const small = await enter(
      await character({ gold: 5, things: [[PELT, 1]] }, { level: 2, name: 'Maly' }),
    );
    const lines = [line(idOf(small, PELT))];
    const put = (chest: ChestKind, more: object = {}) =>
      ask<ChestRejectedMessage>(
        small,
        'chest_put',
        { npcId, chest, lines, ...more },
        'chest_rejected',
      );
    expect(await put('own')).toEqual({
      action: 'put',
      reason: 'no_session',
      i18nKey: 'error.chest.no_session',
    });
    await open(small);
    expect(await put('shared')).toEqual({
      action: 'put',
      reason: 'level_too_low',
      i18nKey: 'error.chest.level_too_low',
      params: { level: 5 },
    });
    const gold = { npcId, chest: 'shared', lines: [], gold: 8 };
    expect(await ask(small, 'chest_take', gold, 'chest_rejected')).toEqual({
      action: 'take',
      reason: 'not_enough_gold',
      i18nKey: 'error.chest.not_enough_gold',
      params: { missing: 8 },
    });
    const { rejected } = harness.deps.metrics.chest;
    expect(await counterValue(rejected, { reason: 'level_too_low' })).toBe(1);
    await sleep(150);
    expect(small.log.all('chest_rejected')).toHaveLength(3);
    expect(small.log.all('inventory_rejected')).toEqual([]);
  });

  it('a whole bag goes in one message', async () => {
    const things = Array.from({ length: 40 }, () => [MACE, 1] as const);
    const a = await enter(await character({ things }));
    await open(a);
    const lines = a.bag.items.map(({ instanceId }) => line(instanceId));
    const delta = await ask<ChestDeltaMessage>(
      a,
      'chest_put',
      { npcId, chest: 'own', lines },
      'chest_delta',
    );
    expect(delta.upserted).toHaveLength(40);
    expect(a.log.all<InventoryDeltaMessage>('inventory_delta').at(-1)?.removed).toHaveLength(40);
    expectVerified(a.character);
  });
});

describe('ZoneRoom: two characters of one account', () => {
  async function siblings() {
    const first = await character({ things: [[MACE, 1]] });
    const second = await character({}, { accountId: first.accountId });
    const [a, b] = [await enter(first), await enter(second)];
    await open(a);
    await open(b);
    return { a, b, mace: idOf(a, MACE) };
  }

  it('both see a change; both hands on one thing: one gets it, the other the new picture', async () => {
    const { a, b, mace } = await siblings();
    const move = { npcId, chest: 'shared', lines: [line(mace)] };
    await ask(a, 'chest_put', move, 'chest_delta');
    const seen = await b.log.next<ChestDeltaMessage>('chest_delta');
    expect(seen).toMatchObject({ mine: false, revision: 1, upserted: [{ instanceId: mace }] });
    expect(b.log.all('inventory_delta')).toEqual([]);

    // Long enough for both wishes to be planned on the same picture.
    stored.setApplyDelayMs(120);
    b.room.send('chest_take', move);
    a.room.send('chest_take', move);
    await eventually(() => {
      const answers = [...a.log.all('chest_rejected'), ...b.log.all('chest_rejected')];
      expect(answers).toMatchObject([
        { action: 'take', reason: 'changed', i18nKey: 'error.chest.changed' },
      ]);
    });
    const loser = a.log.all('chest_rejected').length > 0 ? a : b;
    expect(await loser.log.next<ChestOpenMessage>('chest_open', 2)).toMatchObject({
      shared: { revision: 2, items: [] },
    });
    await sleep(200);
    const bags = [a, b].flatMap(({ character: { id } }) => stored.snapshotOf(id)!.items);
    expect(bags.filter(({ instanceId }) => instanceId === mace)).toHaveLength(1);
    // The bag of the loser was right all the time.
    expect(loser.log.all('inventory')).toHaveLength(1);
    expectVerified(a.character, b.character);
  });

  it('a lost answer: bag, then chests, and the sibling sees it as well', async () => {
    const { a, b, mace } = await siblings();
    loseAnswer = true;
    const mark = a.log.messages.length;
    a.room.send('chest_put', { npcId, chest: 'shared', lines: [line(mace)] });
    expect(await a.log.next<ChestOpenMessage>('chest_open', 2)).toMatchObject({
      shared: { revision: 1, items: [{ instanceId: mace }] },
    });
    expect(typesSince(a, mark)).toEqual(['chest_rejected', 'inventory', 'chest_open']);
    expect(a.log.all('chest_rejected')).toEqual([
      { action: 'put', reason: 'failed', i18nKey: 'error.chest.failed' },
    ]);
    expect(a.log.all<InventoryMessage>('inventory').at(-1)).toMatchObject({
      revision: 2,
      items: [],
    });
    expect(await b.log.next<ChestOpenMessage>('chest_open', 2)).toMatchObject({
      shared: { revision: 1, items: [{ instanceId: mace }] },
    });
    // Everything goes on from there.
    const take = { npcId, chest: 'shared', lines: [line(mace)] };
    expect(await ask(b, 'chest_take', take, 'chest_delta')).toMatchObject({ revision: 2 });
    expectVerified(a.character, b.character);
  });
});

describe('ZoneRoom chests over a bad day', () => {
  it('chests that cannot be read stay closed and say so; the next try opens them', async () => {
    const a = await enter(await character());
    stored.failNext('db_error');
    const straight = { npcId, seq: 1, open: 'chest' };
    expect(await ask(a, 'npc_interact', straight, 'chest_rejected')).toEqual({
      action: 'open',
      reason: 'failed',
      i18nKey: 'error.chest.failed',
    });
    expect(a.log.all('chest_open')).toEqual([]);
    await open(a);
  });

  it('opening the chests also heals a bag whose last change lost its answer', async () => {
    const a = await enter(await character({ things: [[MACE, 1]] }));
    loseAnswer = true;
    const move = { from: 'bag:0', to: 'bag:7' };
    expect(await ask(a, 'item_move', move, 'inventory_rejected')).toMatchObject({
      reason: 'failed',
    });
    const mark = a.log.messages.length;
    await open(a);
    expect(typesSince(a, mark)).toEqual(['inventory', 'chest_open']);
    expect(a.log.all<InventoryMessage>('inventory').at(-1)).toMatchObject({
      revision: 2,
      items: [{ slot: 'bag:7', itemId: MACE }],
    });
    // A bag that is right is not sent again.
    a.room.send('npc_close', {});
    await a.log.next('npc_closed');
    await open(a);
    expect(a.log.all('inventory')).toHaveLength(2);
  });

  it('chests read in the very step the talk ends never open a window behind it', async () => {
    const a = await enter(await character({ things: [[MACE, 1]] }));
    for (let round = 1; round <= 5; round++) {
      let read = () => {};
      readGate = new Promise((resolve) => (read = resolve));
      a.room.send('npc_interact', { npcId, seq: round });
      await a.log.next('npc_dialogue', round);
      a.room.send('npc_choose', { npcId, node: 'first', option: 'chest' });
      await sleep(130);
      const mark = a.log.messages.length;
      // The row, `Esc` right after it: both fall into one step.
      read();
      a.room.send('npc_close', {});
      await a.log.next('npc_closed', round);
      await sleep(130);
      const types = typesSince(a, mark);
      expect(types.at(-1), types.join()).toBe('npc_closed');
    }
  });

  it.each([
    ['at once', 0],
    ['after the commit', 400],
  ])('leaves behind a move and comes back %s: the thing is in the chest', async (_when, pause) => {
    const a = await enter(await character({ things: [[MACE, 1]] }));
    const mace = idOf(a, MACE);
    await open(a);
    stored.setApplyDelayMs(200);
    a.room.send('chest_put', { npcId, chest: 'own', lines: [line(mace)] });
    await sleep(130);
    await a.room.leave(true);
    await sleep(pause);
    const b = await enter(a.character);
    stored.setApplyDelayMs(0);
    await eventually(() =>
      expect(b.log.all<InventoryMessage>('inventory').at(-1)).toMatchObject({ items: [] }),
    );
    expect(await open(b)).toMatchObject({ own: { revision: 1, items: [{ instanceId: mace }] } });
    expectVerified(a.character);
  });

  it('a takeover and a reconnection shut the chests; the page opens them anew', async () => {
    const a = await enter(await character({ things: [[MACE, 1]] }));
    const lines = [line(idOf(a, MACE))];
    await open(a);
    const b = await enter(a.character);
    expect(await b.log.next<NpcClosedMessage>('npc_closed')).toEqual({
      npcId,
      reason: 'cancelled',
    });
    const put = { npcId, chest: 'own', lines };
    expect(await ask(b, 'chest_put', put, 'chest_rejected')).toMatchObject({
      reason: 'no_session',
    });
    await open(b);
    b.room.reconnection.enabled = true;
    b.room.reconnection.minUptime = 0;
    const back = new Promise<void>((resolve) => b.room.onReconnect(() => resolve()));
    void b.room.leave(false);
    await back;
    b.room.reconnection.enabled = false;
    expect(await ask(b, 'chest_put', put, 'chest_rejected')).toMatchObject({
      reason: 'no_session',
    });
    await open(b);
    expect(await ask(b, 'chest_put', put, 'chest_delta')).toMatchObject({ mine: true });
  });

  it('maintenance waits for the running move', async () => {
    const a = await enter(await character({ things: [[MACE, 1]] }));
    const lines = [line(idOf(a, MACE))];
    await open(a);
    stored.setApplyDelayMs(400);
    a.room.send('chest_put', { npcId, chest: 'shared', lines });
    await sleep(150);
    monitor.open(Date.now());
    expect(await a.log.next('error', 1, 6000)).toMatchObject({ code: 4010 });
    expect(stored.chestOf(a.character.id, 'shared')).toMatchObject({ revision: 1 });
    expect(stored.snapshotOf(a.character.id)?.items).toEqual([]);
    expectVerified(a.character);
  });

  it('a storm: nothing lost or doubled, and the next picture is true', async () => {
    const things = [
      [MACE, 1],
      [PELT, 40],
      [MACE, 1],
      [PELT, 7],
    ] as const;
    const first = await character({ gold: 60, things });
    const players = [
      first,
      await character({ gold: 60, things }, { accountId: first.accountId }),
      await character({ gold: 60, things }),
    ];
    const report = await chestStorm({ harness, npcId, bad, players, stored, lives: 7, seed: 2 });
    expectVerified(...players);
    const holdings = (ids: CharacterRecord[], kinds: ChestKind[]) =>
      ids.flatMap(({ id }) => [
        stored.snapshotOf(id)!,
        ...kinds.flatMap((kind) => stored.chestOf(id, kind) ?? []),
      ]);
    // The stranger has what it brought, and so has the account.
    for (const [mine, count] of [
      [[...holdings([players[0]!], ['own', 'shared']), ...holdings([players[1]!], ['own'])], 2],
      [holdings([players[2]!], ['own', 'shared']), 1],
    ] as const) {
      const all = { items: mine.flatMap(({ items }) => items), currency: 0 };
      expect(Object.fromEntries(snapshotTotals(all).items)).toEqual({
        ...{ [MACE]: 2 * count, [PELT]: 47 * count },
      });
      expect(mine.map(({ currency }) => currency).reduce((sum, gold) => sum + gold, 0)).toBe(
        60 * count,
      );
    }
    expect(report.moved).toBeGreaterThan(10);
    expect(bad.met.lost + bad.met.thrown).toBeGreaterThan(0);
  }, 60_000);
});
