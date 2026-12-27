/**
 * M5 (docs/milestones/M5.md §6.7): the read-only inventory operator CLI – argument parsing,
 * output formatting and commands on a fake admin repository, exit codes, terminal-safe output,
 * and the real entry point for usage errors (no database needed). The end-to-end run against
 * PostgreSQL is in inventory.db.test.ts.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { ChestKind, InventorySnapshot } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LEDGER_LIMIT,
  economyReportOf,
  EXIT_ERROR,
  EXIT_OK,
  EXIT_USAGE,
  formatShow,
  INVENTORY_USAGE,
  itemNamesOf,
  parseInventoryArgs,
  runInventoryCli,
  type InventoryCliDeps,
} from '../src/cli/inventory-command';
import type {
  ChestsRecord,
  EconomyData,
  EconomyItem,
  InventoryAdminRepository,
  InventoryCharacterRef,
  InventoryVerifyReport,
  InventoryVerifyResult,
  LedgerRecord,
} from '../src/inventory/types';

const SERVER_DIR = fileURLToPath(new URL('..', import.meta.url));
const CHAR: InventoryCharacterRef = {
  id: '11111111-2222-4333-8444-555555555555',
  name: 'Bořivoj',
  classId: 'class.warden',
  level: 3,
  deletedAt: null,
};
const SNAPSHOT: InventorySnapshot = {
  revision: 4,
  currency: 37,
  items: [
    { slot: 'bag:0', instanceId: 'a', itemId: 'item.healing_draught', qty: 2 },
    { slot: 'bag:3', instanceId: 'b', itemId: 'item.wolf_pelt', qty: 1 },
    { slot: 'equip:right_hand', instanceId: 'c', itemId: 'item.oak_cudgel', qty: 1 },
  ],
};
const LEDGER: LedgerRecord[] = [
  {
    id: 12,
    txId: 'abcdef12-0000-4000-8000-000000000000',
    characterId: CHAR.id,
    reason: 'loot',
    op: 'currency',
    instanceId: null,
    itemId: null,
    qtyDelta: 0,
    currencyDelta: 5,
    fromSlot: null,
    toSlot: null,
    sourceRef: 'room:7',
    chest: null,
    characterName: 'Bořivoj',
    createdAt: new Date(Date.UTC(2026, 11, 21, 10, 15)),
  },
  {
    id: 11,
    txId: 'abcdef12-0000-4000-8000-000000000000',
    characterId: CHAR.id,
    reason: 'loot',
    op: 'create',
    instanceId: 'b',
    itemId: 'item.wolf_pelt',
    qtyDelta: 1,
    currencyDelta: 0,
    fromSlot: null,
    toSlot: 'bag:3',
    sourceRef: 'room:7',
    chest: null,
    characterName: 'Bořivoj',
    createdAt: new Date(Date.UTC(2026, 11, 21, 10, 15)),
  },
];

/** 1000 in and 400 out, 100 of both undone by buy-backs: (400 - 100) / (1000 - 100). */
const ECONOMY: EconomyData = {
  bots: null,
  flows: [
    { reason: 'loot', in: 600, out: 0, transactions: 90 },
    { reason: 'shop_buy', in: 0, out: 300, transactions: 4 },
    { reason: 'shop_buyback', in: 0, out: 100, transactions: 2 },
    { reason: 'shop_sell', in: 400, out: 0, transactions: 12 },
  ],
  items: [
    { reason: 'shop_buy', itemId: 'item.oak_cudgel', qty: 1, transactions: 1 },
    { reason: 'shop_buy', itemId: 'item.healing_draught', qty: 25, transactions: 3 },
    { reason: 'shop_buyback', itemId: 'item.wolf_pelt', qty: 6, transactions: 2 },
    { reason: 'shop_sell', itemId: 'item.wolf_pelt', qty: 40, transactions: 12 },
  ],
};
const NOW = Date.UTC(2026, 11, 23, 12, 0);

const ACCOUNT_ID = '99999999-aaaa-4bbb-8ccc-dddddddddddd';
const CHESTS: ChestsRecord = {
  accountId: ACCOUNT_ID,
  own: null,
  shared: {
    chestId: '77777777-aaaa-4bbb-8ccc-dddddddddddd',
    kind: 'shared',
    revision: 6,
    currency: 250,
    items: [{ slot: 'chest:4', instanceId: 'd', itemId: 'item.wolf_pelt', qty: 30 }],
  },
};
const verified = (...characters: InventoryVerifyResult[]): InventoryVerifyReport => ({
  ok: characters.every((result) => result.ok),
  characters,
  chests: [],
  transactions: { checked: 0, broken: [] },
});

function fakeAdmin(overrides: Partial<InventoryAdminRepository> = {}) {
  const calls: string[] = [];
  const admin: InventoryAdminRepository = {
    findCharacter(ref) {
      calls.push(`find:${ref}`);
      return Promise.resolve(ref === CHAR.id || ref.toLowerCase() === 'bořivoj' ? CHAR : null);
    },
    snapshot: (id) => Promise.resolve(id === CHAR.id ? SNAPSHOT : null),
    chestsOf: (id) => Promise.resolve(id === CHAR.id ? CHESTS : null),
    ledger(id, limit, reason, chest) {
      calls.push(`ledger:${limit}${reason ? `:${reason}` : ''}${chest ? `:${chest}` : ''}`);
      return Promise.resolve(id === CHAR.id ? LEDGER.slice(0, limit) : []);
    },
    verify(id) {
      calls.push(`verify:${id ?? 'all'}`);
      return Promise.resolve(verified({ character: CHAR, ok: true, mismatches: [] }));
    },
    economy(since) {
      calls.push(`economy:${since.toISOString()}`);
      return Promise.resolve(ECONOMY);
    },
    ...overrides,
  };
  return { admin, calls };
}

async function run(argv: string[], admin = fakeAdmin().admin) {
  let out = '';
  let err = '';
  const deps: InventoryCliDeps = {
    admin,
    starterKitAt: () => Promise.resolve(new Date(Date.UTC(2026, 11, 21, 9, 0))),
    itemName: (id) => (id === 'item.oak_cudgel' ? 'Dubový obušek' : undefined),
    now: () => NOW,
    out: (text) => (out += text),
    err: (text) => (err += text),
  };
  const code = await runInventoryCli(argv, deps);
  return { code, out, err };
}

describe('parseInventoryArgs', () => {
  it('parses the three commands with defaults', () => {
    expect(parseInventoryArgs(['show', 'Bořivoj'])).toEqual({
      ok: true,
      command: { kind: 'show', ref: 'Bořivoj', json: false },
    });
    expect(parseInventoryArgs(['ledger', CHAR.id])).toEqual({
      ok: true,
      command: {
        kind: 'ledger',
        ref: CHAR.id,
        limit: DEFAULT_LEDGER_LIMIT,
        reason: null,
        chest: null,
        json: false,
      },
    });
    expect(parseInventoryArgs(['ledger', 'x', '--limit', '7', '--json'])).toMatchObject({
      ok: true,
      command: { limit: 7, json: true },
    });
    expect(parseInventoryArgs(['verify'])).toEqual({
      ok: true,
      command: { kind: 'verify', ref: null, json: false },
    });
    expect(parseInventoryArgs(['--help'])).toEqual({ ok: true, command: { kind: 'help' } });
  });

  it('refuses usage errors', () => {
    for (const argv of [
      [],
      ['bogus'],
      ['show'],
      ['ledger'],
      ['ledger', 'x', '--limit', '0'],
      ['ledger', 'x', '--limit', '1001'],
      ['ledger', 'x', '--limit', 'abc'],
      ['show', 'x', '--limit', '3'],
      ['verify', '--nope'],
    ]) {
      expect(parseInventoryArgs(argv).ok, argv.join(' ')).toBe(false);
    }
  });
});

describe('inventory CLI commands', () => {
  it('show prints the paper doll, bag, money and starter kit date', async () => {
    const { code, out } = await run(['show', 'Bořivoj']);
    expect(code).toBe(EXIT_OK);
    expect(out).toContain('Bořivoj');
    expect(out).toContain('revision 4   money 37');
    expect(out).toContain('starter kit 2026-12-21T09:00Z');
    expect(out).toMatch(/right_hand\s+Dubový obušek \(item\.oak_cudgel\)/);
    expect(out).toMatch(/head\s+-/);
    expect(out).toMatch(/bag:0\s+2× item\.healing_draught/);
    expect(out).toContain('Bag (2 used):');
  });

  it('show names the buckle beside its place, also where nothing is worn (V3)', async () => {
    const buckles = { right_hand: 3, head: 1 };
    const { admin } = fakeAdmin({ snapshot: () => Promise.resolve({ ...SNAPSHOT, buckles }) });
    const { out } = await run(['show', 'Bořivoj'], admin);
    expect(out).toMatch(/right_hand\s+Dubový obušek \(item\.oak_cudgel\) {2}buckle 3\n/);
    expect(out).toMatch(/head\s+- {2}buckle 1\n/);
    expect(out.match(/buckle/g)).toHaveLength(2);
    const json = await run(['show', 'Bořivoj', '--json'], admin);
    expect(JSON.parse(json.out)).toMatchObject({ buckles });
  });

  it('show --json includes the snapshot', async () => {
    const { code, out } = await run(['show', CHAR.id, '--json']);
    expect(code).toBe(EXIT_OK);
    expect(JSON.parse(out)).toMatchObject({
      character: CHAR,
      revision: 4,
      currency: 37,
      starterKitAt: '2026-12-21T09:00:00.000Z',
    });
  });

  it('marks a deleted character in show, ledger, verify and JSON (M4.11)', async () => {
    const deletedAt = new Date(Date.UTC(2026, 11, 22, 8, 30));
    const gone: InventoryCharacterRef = { ...CHAR, deletedAt };
    const { admin } = fakeAdmin({
      findCharacter: () => Promise.resolve(gone),
      verify: () => Promise.resolve(verified({ character: gone, ok: true, mismatches: [] })),
    });
    const show = await run(['show', 'Bořivoj'], admin);
    expect(show.code).toBe(EXIT_OK);
    expect(show.out.split('\n')[0]).toBe(
      `Bořivoj (deleted 2026-12-22T08:30Z)  ${CHAR.id}  class.warden  level 3`,
    );
    const ledger = await run(['ledger', 'Bořivoj'], admin);
    expect(ledger.out).toContain('Bořivoj (deleted 2026-12-22T08:30Z)');
    const verify = await run(['verify'], admin);
    expect(verify.code).toBe(EXIT_OK);
    expect(verify.out).toContain('ok        Bořivoj (deleted 2026-12-22T08:30Z)');
    const json = await run(['show', 'Bořivoj', '--json'], admin);
    expect(JSON.parse(json.out)).toMatchObject({
      character: { id: CHAR.id, deletedAt: '2026-12-22T08:30:00.000Z' },
    });
  });

  it('an unknown character is an error (exit 1)', async () => {
    const { code, err } = await run(['show', 'Nikdo']);
    expect(code).toBe(EXIT_ERROR);
    expect(err).toContain('No character matches "Nikdo"');
  });

  it('ledger prints rows (limit passed on) and JSON', async () => {
    const { admin, calls } = fakeAdmin();
    const text = await run(['ledger', 'Bořivoj', '--limit', '5'], admin);
    expect(text.code).toBe(EXIT_OK);
    expect(calls).toContain('ledger:5');
    expect(text.out).toContain('money +5');
    expect(text.out).toMatch(/item\.wolf_pelt \+1 {2}- -> bag:3 {2}\[room:7\]/);
    const json = await run(['ledger', 'Bořivoj', '--json']);
    expect(JSON.parse(json.out)).toHaveLength(2);
  });

  it('verify: ok → exit 0; a mismatch → exit 1 with details', async () => {
    const ok = await run(['verify']);
    expect(ok.code).toBe(EXIT_OK);
    expect(ok.out).toContain('1 checked, 0 mismatching');
    const bad: InventoryVerifyResult = {
      character: CHAR,
      ok: false,
      mismatches: [{ itemId: '$currency', ledger: 30, held: 37 }],
    };
    const { admin } = fakeAdmin({ verify: () => Promise.resolve(verified(bad)) });
    const result = await run(['verify', 'Bořivoj'], admin);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.out).toContain('MISMATCH');
    expect(result.out).toContain('$currency: ledger 30, held 37');
  });

  it('chests (M6.5): show, the rows of one chest and who wrote them', async () => {
    const show = await run(['show', CHAR.id]);
    expect(show.out).toContain('Chest: never opened');
    expect(show.out).toContain('Shared chest (account 99999999), 1 used, revision 6   money 250:');
    expect(show.out).toMatch(/chest:4\s+30× item\.wolf_pelt/);
    const json = await run(['show', CHAR.id, '--json']);
    expect(JSON.parse(json.out)).toMatchObject({
      chests: { account: '99999999', own: null, shared: { revision: 6, currency: 250 } },
    });

    const row: LedgerRecord = {
      ...(LEDGER[1] as LedgerRecord),
      reason: 'chest_put',
      op: 'move',
      qtyDelta: 30,
      fromSlot: 'bag:3',
      toSlot: 'chest:4',
      sourceRef: 'npc.hedvika',
      chest: 'shared',
      characterName: 'Vlasta',
    };
    const asked: Array<ChestKind | undefined> = [];
    const { admin } = fakeAdmin({
      ledger(_id, _limit, _reason, chest) {
        asked.push(chest);
        return Promise.resolve([row, { ...row, chest: null, qtyDelta: -30 }]);
      },
    });
    const ofChest = await run(['ledger', CHAR.id, '--chest', 'shared'], admin);
    expect(ofChest.out).toMatch(
      /chest_put {5}move {6}chest shared {2}item\.wolf_pelt \+30 {2}bag:3 -> chest:4 {2}\[npc\.hedvika\] {2}by Vlasta/,
    );
    const own = await run(['ledger', CHAR.id, '--reason', 'chest_put'], admin);
    expect(own.out).toMatch(/move {20}item\.wolf_pelt -30/);
    expect(own.out).not.toContain('by Vlasta');
    expect(asked).toEqual(['shared', undefined]);
    for (const argv of [
      ['ledger', 'x', '--chest', 'both'],
      ['verify', '--chest', 'own'],
    ]) {
      expect(parseInventoryArgs(argv).ok, argv.join(' ')).toBe(false);
    }
    // Without a chest the lines are what they always were.
    expect((await run(['ledger', CHAR.id])).out).toMatch(/create {4}item\.wolf_pelt/);
  });

  it('verify (M6.5) names a wrong chest and a transaction that is not zero-sum', async () => {
    const report: InventoryVerifyReport = {
      ok: false,
      characters: [{ character: CHAR, ok: true, mismatches: [] }],
      chests: [
        {
          chestId: 'c-own',
          kind: 'own',
          character: CHAR,
          accountId: null,
          ok: true,
          mismatches: [],
        },
        {
          chestId: 'c-shared',
          kind: 'shared',
          character: null,
          accountId: ACCOUNT_ID,
          ok: false,
          mismatches: [{ itemId: 'item.wolf_pelt', ledger: 30, held: 31 }],
        },
      ],
      transactions: {
        checked: 12,
        broken: [
          { txId: 'tx-1', characterId: CHAR.id, sums: [{ itemId: 'item.wolf_pelt', sum: 1 }] },
        ],
      },
    };
    const { admin } = fakeAdmin({ verify: () => Promise.resolve(report) });
    const { code, out } = await run(['verify'], admin);
    expect(code).toBe(EXIT_ERROR);
    expect(out).toContain('ok        chest of Bořivoj');
    expect(out).toContain('MISMATCH  shared chest of account 99999999  c-shared');
    expect(out).toContain('item.wolf_pelt: ledger 30, held 31');
    expect(out).toContain(`MISMATCH  chest transaction tx-1 of ${CHAR.id}`);
    expect(out).toContain('item.wolf_pelt: adds up to +1 instead of 0');
    expect(out).toContain('2 chests checked, 1 mismatching');
    expect(out).toContain('12 chest transactions checked, 1 not adding up to zero');
    const json = await run(['verify', '--json'], admin);
    expect(json.code).toBe(EXIT_ERROR);
    expect(json.out).not.toContain(ACCOUNT_ID);
    expect(JSON.parse(json.out)).toMatchObject({
      ok: false,
      chests: [{}, { account: '99999999' }],
    });
  });

  it('a repository error prints a reduced message and exits 1 (never throws)', async () => {
    const { admin } = fakeAdmin({
      findCharacter: () => Promise.reject(new Error('connection refused')),
    });
    const { code, err } = await run(['show', 'x'], admin);
    expect(code).toBe(EXIT_ERROR);
    expect(err).toContain('error: connection refused');
  });

  it('usage errors exit 2 with the usage text', async () => {
    const { code, err } = await run(['nope']);
    expect(code).toBe(EXIT_USAGE);
    expect(err).toContain(INVENTORY_USAGE);
  });

  it('player-supplied names are terminal-safe', () => {
    const text = formatShow(
      { ...CHAR, name: 'Zlý\u001b[31m' },
      { revision: 0, currency: 0, items: [] },
      null,
      () => undefined,
    );
    expect(text).not.toContain('\u001b');
    expect(text).toContain('starter kit not granted yet');
    expect(text).toContain('(empty)');
  });

  it('itemNamesOf resolves items and the currency through the Czech catalog', () => {
    const name = itemNamesOf({
      items: { 'item.a': { name_key: 'item.a.name' } },
      balance: { currency: { id: 'currency.gold', name_key: 'currency.gold.name' } },
      i18n: { cs: { 'item.a.name': 'Áčko', 'currency.gold.name': 'Zlaťáky' } },
    });
    expect(name('item.a')).toBe('Áčko');
    expect(name('currency.gold')).toBe('Zlaťáky');
    expect(name('item.b')).toBeUndefined();
    expect(name('constructor')).toBeUndefined();
  });
});

describe('inventory CLI entry point', () => {
  it('usage error and help without a database', () => {
    const bad = spawnSync('node_modules/.bin/tsx', ['src/cli/inventory.ts', 'bogus'], {
      cwd: SERVER_DIR,
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(bad.status).toBe(EXIT_USAGE);
    expect(bad.stderr).toContain('unknown command: bogus');
    const help = spawnSync('node_modules/.bin/tsx', ['src/cli/inventory.ts', '--help'], {
      cwd: SERVER_DIR,
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(help.status).toBe(EXIT_OK);
    expect(help.stdout).toContain('Usage: inventory');
  });
});

describe('economy and ledger --reason (M6)', () => {
  it('parses --since (default 7 days) and --reason', () => {
    expect(parseInventoryArgs(['economy'], NOW)).toEqual({
      ok: true,
      command: { kind: 'economy', since: new Date(NOW - 7 * 86_400_000), json: false },
    });
    expect(parseInventoryArgs(['economy', '--since', '24h', '--json'], NOW)).toEqual({
      ok: true,
      command: { kind: 'economy', since: new Date(NOW - 86_400_000), json: true },
    });
    expect(parseInventoryArgs(['ledger', 'x', '--reason', 'shop_sell'])).toMatchObject({
      ok: true,
      command: { reason: 'shop_sell' },
    });
    for (const argv of [
      ['economy', 'Bořivoj'],
      ['economy', '--since', 'yesterday'],
      ['economy', '--limit', '5'],
      ['ledger', 'x', '--reason', 'theft'],
      ['ledger', 'x', '--since', '7d'],
      ['verify', '--reason', 'loot'],
    ]) {
      expect(parseInventoryArgs(argv).ok, argv.join(' ')).toBe(false);
    }
  });

  it('passes the reason to the repository', async () => {
    const { admin, calls } = fakeAdmin();
    expect((await run(['ledger', CHAR.id, '--reason', 'shop_buy'], admin)).code).toBe(EXIT_OK);
    expect(calls).toContain(`ledger:${DEFAULT_LEDGER_LIMIT}:shop_buy`);
  });

  it('prints money per reason, the sink ratio without buy-backs and the item lists', async () => {
    const { admin, calls } = fakeAdmin();
    const { code, out } = await run(['economy', '--since', '24h'], admin);
    expect(code).toBe(EXIT_OK);
    expect(calls).toEqual(['economy:2026-12-22T12:00:00.000Z']);
    const lines = out.split('\n');
    expect(lines[0]).toBe('Economy since 2026-12-22T12:00Z');
    const reasons = lines.map((line) => line.trim().split(/\s+/));
    expect(reasons).toContainEqual(['loot', '600', '0', '90']);
    expect(reasons).toContainEqual(['shop_buyback', '0', '100', '2']);
    expect(reasons).toContainEqual(['total', '1000', '400']);
    expect(out).toContain('Sink ratio 0.33');
    expect(out.indexOf('item.healing_draught')).toBeLessThan(out.indexOf('Dubový obušek'));
    expect(out).toMatch(/40×\s+in\s+12 trades\s+\(6\)\s+item\.wolf_pelt/);
  });

  it('--json carries the same report', async () => {
    const { out } = await run(['economy', '--json']);
    expect(JSON.parse(out)).toMatchObject({
      since: '2026-12-16T12:00:00.000Z',
      in: 1000,
      out: 400,
      sinkRatio: 0.333,
      bought: [
        { itemId: 'item.healing_draught', qty: 25, transactions: 3 },
        { itemId: 'item.oak_cudgel', qty: 1, transactions: 1 },
      ],
      sold: [{ itemId: 'item.wolf_pelt', qty: 40, transactions: 12, takenBack: 6 }],
    });
  });

  it('a step of a buckle is money taken out of the game (V3)', async () => {
    const temper = { reason: 'temper', in: 0, out: 500, transactions: 2 } as const;
    const { admin } = fakeAdmin({
      economy: () => Promise.resolve({ ...ECONOMY, flows: [...ECONOMY.flows, temper] }),
    });
    const { out } = await run(['economy'], admin);
    expect(out.split('\n').map((line) => line.trim().split(/\s+/))).toContainEqual([
      ...['temper', '0', '500', '2'],
    ]);
    // (400 + 500 - 100) / (1000 - 100)
    expect(out).toContain('Sink ratio 0.89');
  });

  it('money of the bots is one line of its own and in no other number (M4.19)', async () => {
    const plain = (await run(['economy'])).out;
    expect(plain).not.toContain('Bots');
    const bots = { in: 4200, out: 1700 };
    const { admin } = fakeAdmin({ economy: () => Promise.resolve({ ...ECONOMY, bots }) });
    const line = 'Bots of the server (not counted above): in 4200, out 1700\n';
    expect((await run(['economy'], admin)).out).toBe(`${plain}\n${line}`);
    expect(JSON.parse((await run(['economy', '--json'], admin)).out)).toMatchObject({
      in: 1000,
      bots,
    });
    const only = fakeAdmin({ economy: () => Promise.resolve({ flows: [], items: [], bots }) });
    expect((await run(['economy'], only.admin)).out).toContain(`no money moved.\n${line}`);
  });

  it('an empty range has no ratio; the lists hold at most ten items', async () => {
    const empty = fakeAdmin({
      economy: () => Promise.resolve({ flows: [], items: [], bots: null }),
    });
    expect((await run(['economy'], empty.admin)).out).toBe(
      'Economy since 2026-12-16T12:00Z: no money moved.\n',
    );
    const many = Array.from({ length: 14 }, (_, i): EconomyItem => ({
      reason: 'shop_buy',
      itemId: `item.x${String(i).padStart(2, '0')}`,
      qty: i,
      transactions: 1,
    }));
    const report = economyReportOf(new Date(NOW), { flows: [], items: many, bots: null });
    expect(report.sinkRatio).toBeNull();
    expect(report.bought).toHaveLength(10);
    expect(report.bought[0]?.itemId).toBe('item.x13');
  });
});
