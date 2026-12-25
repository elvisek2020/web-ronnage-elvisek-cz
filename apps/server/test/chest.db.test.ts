/**
 * M6.5 (ADR 0083): chests on PostgreSQL. The Drizzle repository against the shared cases, the eight tests of concurrency
 * and damage, and migration 0018. In a database of its own: it locks tables, kills connections and breaks rows.
 * Needs a disposable PostgreSQL: `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chestSlotKey, type ChestKind, type InventoryOp } from '@ronnage/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CharacterRepository } from '../src/characters/types';
import type {
  InventoryAdminRepository,
  InventoryApplyResult,
  InventoryRepository,
} from '../src/inventory/types';
import { createAccountSettingsRepository, createDatabase, type Database } from '../src/persistence';
import { setting } from './account-settings-cases';
import {
  caseRng,
  committed,
  describeChestRepository,
  expectSums,
  give,
  moneyOps,
  moveInput,
  open,
  randomMove,
  type ChestRepoHarness,
} from './chest-repository-cases';
import {
  countBy,
  createChestDatabase,
  moveThing,
  withRetry,
  type ChestDatabase,
} from './support-chest-db';
import {
  appendMigration,
  createOwnDatabase,
  MIGRATIONS_DIR,
  migrationsUpTo,
  type OwnDatabase,
} from './support-db';

const url = process.env.DATABASE_URL;
const SERVER_DIR = fileURLToPath(new URL('..', import.meta.url));
const HERB = 'item.test_herb';
const SWORD = 'item.test_sword';

const sqlState = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
};

describe.skipIf(!url)('chests on PostgreSQL', () => {
  let db: ChestDatabase;
  let own: OwnDatabase;
  let database: Database;
  let characters: CharacterRepository;
  let repo: InventoryRepository;
  let admin: InventoryAdminRepository;
  let failures: string[];
  let harness: ChestRepoHarness;

  beforeAll(async () => {
    db = await createChestDatabase(url ?? '', 'ronnage_chests');
    ({ own, database, characters, repo, admin, failures, harness } = db);
  });
  afterAll(() => db.close());
  beforeEach(() => {
    failures.length = 0;
  });
  const twins = () => db.twins();
  const put = moveThing;
  const answers = (results: readonly InventoryApplyResult[]) =>
    countBy(results, (result) => (result.ok ? 'ok' : result.reason));

  describeChestRepository('Drizzle InventoryRepository: chests (contract cases)', () =>
    Promise.resolve(harness),
  );

  describe('at the same time', () => {
    it('1: 20 puts of one stack: one wins', async () => {
      const { a } = await twins();
      const [herb = ''] = await give(repo, a, [[HERB, 9]]);
      const view = await open(repo, a);
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          repo.apply(
            moveInput(a, view, view.shared, 'chest_put', put(herb, 'bag:0', chestSlotKey(i))),
          ),
        ),
      );
      expect(answers(results)).toEqual({ ok: 1, conflict: 19 });
      const after = await open(repo, a);
      expect(after.bag.items).toEqual([]);
      expect(after.shared.items).toMatchObject([{ instanceId: herb, qty: 9 }]);
      await expectSums(harness, [a]);
      expect(failures).toEqual([]);
    });

    it('2: two characters, 20 takes of one thing: one wins, the thing is there once', async () => {
      const { a, b } = await twins();
      for (let round = 0; round < 5; round++) {
        const [sword = ''] = await give(repo, a, [[SWORD, 1]]);
        const before = await open(repo, a);
        committed(
          await repo.apply(
            moveInput(a, before, before.shared, 'chest_put', put(sword, 'bag:0', 'chest:0')),
          ),
        );
        const views = new Map([
          [a, await open(repo, a)],
          [b, await open(repo, b)],
        ]);
        const results = await Promise.all(
          Array.from({ length: 20 }, (_, i) => {
            const who = i % 2 === 0 ? a : b;
            const view = views.get(who)!;
            return repo.apply(
              moveInput(
                who,
                view,
                view.shared,
                'chest_take',
                put(sword, 'chest:0', `bag:${30 + round}`),
              ),
            );
          }),
        );
        expect(results.filter((result) => result.ok)).toHaveLength(1);
        // Ten lost the race for their own bag or for the chest, never for another reason.
        const { ok: _one, conflict = 0, chest_conflict = 0, ...rest } = answers(results);
        expect([conflict + chest_conflict, rest]).toEqual([19, {}]);
        const where = await own.query<{ n: string }>(
          'SELECT count(*) AS n FROM item_instance WHERE id = $1',
          [sword],
        );
        expect(where).toEqual([{ n: '1' }]);
      }
      await expectSums(harness, [a, b]);
      expect(failures).toEqual([]);
    });

    it('3: two characters, 200 random moves each: the sums hold, also for a verify in between', async () => {
      const { a, b } = await twins();
      await give(
        repo,
        a,
        [
          [HERB, 40],
          ['item.test_pelt', 12],
          [SWORD, 1],
          [SWORD, 1],
        ],
        500,
      );
      await give(
        repo,
        b,
        [
          [HERB, 7],
          [SWORD, 1],
        ],
        300,
      );
      const stats = { moves: 0, retries: 0 };
      let running = true;
      const player = async (who: string, seed: number) => {
        const rng = caseRng(seed);
        for (let i = 0; i < 200; i++) {
          const kind = rng.int(0, 4) === 0 ? 'own' : 'shared';
          const { done, retries } = await withRetry(repo, who, kind, (view) =>
            randomMove(view, kind, rng),
          );
          stats.moves += done ? 1 : 0;
          stats.retries += retries;
        }
      };
      const auditor = async () => {
        let audits = 0;
        for (; running; audits++) {
          for (const report of [await admin.verify(a), await admin.verify()]) {
            const wrong = [...report.characters, ...report.chests].filter((entry) => !entry.ok);
            expect([wrong, report.transactions.broken]).toEqual([[], []]);
            expect(report.ok).toBe(true);
          }
        }
        return audits;
      };
      const audit = auditor();
      await Promise.all([player(a, 5), player(b, 6)]).finally(() => (running = false));
      expect(await audit).toBeGreaterThan(5);
      const { views, chestTransactions } = await expectSums(harness, [a, b]);
      expect(chestTransactions).toBeGreaterThan(150);
      expect(stats.moves).toBeGreaterThan(250);
      expect(stats.retries).toBeGreaterThan(5); // they really got in each other's way
      const all = [...views.flatMap((view) => [view.bag, view.own]), views[0]!.shared];
      const herbs = all.flatMap((side) => side.items).filter((item) => item.itemId === HERB);
      expect(herbs.reduce((sum, item) => sum + item.qty, 0)).toBe(47);
      expect(all.reduce((sum, side) => sum + side.currency, 0)).toBe(800);
      expect(failures).toEqual([]);
    });

    it('4: the same while the account makes and deletes a third character and saves: no deadlock', async () => {
      const { account, a, b } = await twins();
      await give(
        repo,
        a,
        [
          [HERB, 40],
          [SWORD, 1],
        ],
        500,
      );
      await give(
        repo,
        b,
        [
          [HERB, 10],
          [SWORD, 1],
        ],
        500,
      );
      const settings = createAccountSettingsRepository(database.db);
      let running = true;
      const player = async (who: string, seed: number) => {
        const rng = caseRng(seed);
        for (let i = 0; i < 150; i++) {
          await withRetry(repo, who, 'shared', (view) => randomMove(view, 'shared', rng));
        }
      };
      const owner = async () => {
        let rounds = 0;
        for (; running; rounds++) {
          const third = await db.newCharacter(account);
          await open(repo, third);
          expect((await characters.softDelete(account, third, () => 'ok')).ok).toBe(true);
          // The gate says no only after both locks (account, then character) are held.
          const refused = await characters.softDelete(
            account,
            rounds % 2 === 0 ? a : b,
            () => 'online',
          );
          expect(refused).toMatchObject({ ok: false, reason: 'online' });
        }
        return rounds;
      };
      const saver = async () => {
        for (let n = 0; running; n++) {
          const changedAt = new Date(Date.now() + n);
          await settings.save(account, [
            setting({ section: 'tracking', characterId: a, changedAt }),
          ]);
          const [row] = await own.query<{ version: number }>(
            'SELECT version FROM character WHERE id = $1',
            [b],
          );
          const saved = await characters.saveState({
            characterId: b,
            expectedVersion: row!.version,
            zoneId: 'zone.greenhollow',
            x: n,
            z: 2,
            heading: 0,
            hp: 10,
            mp: 5,
            leftWorld: false,
          });
          expect(saved.ok).toBe(true);
        }
      };
      const [ownerRounds] = await Promise.all([
        owner(),
        saver(),
        Promise.all([player(a, 21), player(b, 22)]).finally(() => (running = false)),
      ]);
      expect(ownerRounds).toBeGreaterThan(5);
      await expectSums(harness, [a, b]);
      // 40P01 = deadlock; a time limit would be a text without a code. Neither, not even once.
      expect(failures).toEqual([]);
      const stats = await own.query<{ deadlocks: string }>(
        'SELECT deadlocks FROM pg_stat_database WHERE datname = current_database()',
      );
      expect(stats).toEqual([{ deadlocks: '0' }]);
    });

    it('5: both characters open for the first time at once: one shared chest', async () => {
      for (let round = 0; round < 15; round++) {
        const { account, a, b } = await twins();
        // Meanwhile somebody tries to delete both: account, then character, the other way round than a chest may.
        const deletes = [a, b, a, b].map((who) =>
          characters.softDelete(account, who, () => 'online'),
        );
        const views = await Promise.all([a, b, a, b, a, b].map((who) => open(repo, who)));
        await Promise.all(deletes);
        expect(new Set(views.map((view) => view.shared.chestId)).size).toBe(1);
        expect(new Set(views.map((view) => view.own.chestId)).size).toBe(2);
        const rows = await own.query(
          'SELECT id FROM item_chest WHERE account_id = $1 OR character_id IN ($2, $3)',
          [account, a, b],
        );
        expect(rows).toHaveLength(3);
      }
    });

    it('6: the connection dies in the middle: db_error, both sides as before', async () => {
      const { a } = await twins();
      const [herb = ''] = await give(repo, a, [[HERB, 9]], 50);
      const before = await open(repo, a);
      // Nobody may write the ledger for a while: the move has already changed the things and waits there.
      const blocker = createDatabase(own.url);
      let result: Promise<InventoryApplyResult> | undefined;
      try {
        await blocker.db.transaction(async (tx) => {
          await tx.execute('LOCK TABLE item_ledger IN SHARE MODE');
          result = repo.apply(
            moveInput(a, before, before.shared, 'chest_put', [
              ...put(herb, 'bag:0', 'chest:5'),
              ...moneyOps(20),
            ]),
          );
          let killed: Array<{ query: string }> = [];
          for (let i = 0; i < 100 && killed.length === 0; i++) {
            await new Promise((resolve) => setTimeout(resolve, 20));
            killed = await own.query<{ query: string }>(
              `SELECT query, pg_terminate_backend(pid) FROM pg_stat_activity
               WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE 'insert into "item_ledger"%'`,
            );
          }
          expect(killed).toHaveLength(1);
        });
        expect(await result).toEqual({ ok: false, reason: 'db_error' });
      } finally {
        await blocker.close();
      }
      expect(failures).toHaveLength(1);
      expect(await open(repo, a)).toEqual(before);
      // The same move goes through afterwards.
      committed(
        await repo.apply(
          moveInput(a, before, before.shared, 'chest_put', put(herb, 'bag:0', 'chest:5')),
        ),
      );
      await expectSums(harness, [a]);
    });
  });

  describe('8: inventory verify', () => {
    it('is clean over full chests and finds each kind of damage', async () => {
      const { account, a, b } = await twins();
      const full = Array.from({ length: 40 }, (): [string, number] => [SWORD, 1]);
      await give(repo, a, full, 90);
      const view = await open(repo, a);
      const others = view.bag.items.slice(1);
      const into = (kind: ChestKind, items: typeof others, ops: InventoryOp[] = []) =>
        open(repo, a).then((now) =>
          repo.apply(
            moveInput(a, now, now[kind], 'chest_put', [
              ...items.map((item, i): InventoryOp => ({
                op: 'move',
                instanceId: item.instanceId,
                from: item.slot,
                to: chestSlotKey(i),
              })),
              ...ops,
            ]),
          ),
        );
      committed(await into('own', others.slice(0, 4)));
      committed(await into('shared', others.slice(4), moneyOps(60)));
      await open(repo, b);
      const clean = await admin.verify(b);
      expect(clean).toMatchObject({ ok: true, transactions: { checked: 1, broken: [] } });
      expect(clean.chests.map((chest) => [chest.kind, chest.accountId])).toEqual(
        expect.arrayContaining([
          ['own', null],
          ['shared', account],
        ]),
      );
      const report = await admin.verify(a);
      expect(report).toMatchObject({ ok: true, transactions: { checked: 2, broken: [] } });
      expect(report.characters).toMatchObject([{ ok: true, character: { id: a } }]);
      expect(report.chests).toHaveLength(2);
      const chestsOfA = await admin.chestsOf(a);
      expect(chestsOfA).toMatchObject({ accountId: account, shared: { currency: 60 } });
      expect(chestsOfA?.shared?.items).toHaveLength(35);
      expect(await admin.chestsOf(randomUUID())).toBeNull();

      // Who sees which rows: the shared chest shows them to the other character too.
      const rowsOfB = await admin.ledger(b, 100, undefined, 'shared');
      expect(rowsOfB).toHaveLength(36);
      expect(rowsOfB.every((row) => row.chest === 'shared' && row.characterId === a)).toBe(true);
      expect(rowsOfB[0]?.characterName).toMatch(/^[a-p]{12}$/);
      expect(await admin.ledger(b, 100, undefined, 'own')).toEqual([]);
      const written = await admin.ledger(a, 1000, 'chest_put');
      expect(countBy(written, (row) => row.chest ?? 'bag')).toEqual({
        bag: 40,
        own: 4,
        shared: 36,
      });

      // Money that only changes its place is no economy.
      const flows = (await admin.economy(new Date(0))).flows.map((flow) => flow.reason);
      expect(flows).toContain('gm_grant');
      expect(flows.filter((reason) => reason.startsWith('chest_'))).toEqual([]);

      const cli = (args: string[]) =>
        spawnSync('node_modules/.bin/tsx', ['src/cli/inventory.ts', ...args], {
          cwd: SERVER_DIR,
          env: { ...process.env, DATABASE_URL: own.url, CONTENT_BUNDLE: '/nonexistent.json' },
          encoding: 'utf8',
          timeout: 60_000,
        });
      const ok = cli(['verify', a]);
      expect(ok.status, ok.stderr + ok.stdout).toBe(0);
      expect(ok.stdout).toContain('2 chests checked, 0 mismatching');
      const show = cli(['show', a]);
      expect(show.stdout).toContain(`Shared chest (account ${account.slice(0, 8)}), 35 used`);
      expect(show.stdout).not.toContain('@');

      // 1. a thing in the chest nobody booked
      const chest = chestsOfA!.shared!;
      const tampered = chest.items[0]!;
      await own.query('UPDATE item_instance SET item_id = $2 WHERE id = $1', [
        tampered.instanceId,
        'item.test_axe',
      ]);
      // 2. money of the chest
      await own.query('UPDATE item_chest SET currency = 61 WHERE id = $1', [chest.chestId]);
      // 3. a transaction that makes one sword; both sides still fit their rows
      const tx = randomUUID();
      await own.query(
        `INSERT INTO item_ledger (tx_id, character_id, reason, op, item_id, qty_delta, from_slot, to_slot)
         VALUES ($1, $2, 'chest_take', 'move', $3, 1, 'chest:1', 'bag:39')`,
        [tx, a, SWORD],
      );
      await own.query(
        `INSERT INTO item_instance (character_id, item_id, qty, slot, created_reason) VALUES ($1, $2, 1, 'bag:39', 'chest_take')`,
        [a, SWORD],
      );
      for (const damaged of [await admin.verify(b), await admin.verify()]) {
        expect(damaged.ok).toBe(false);
        expect(damaged.chests.find((entry) => entry.chestId === chest.chestId)?.mismatches).toEqual(
          [
            { itemId: 'item.test_axe', ledger: 0, held: 1 },
            { itemId: SWORD, ledger: 35, held: 34 },
            { itemId: '$currency', ledger: 60, held: 61 },
          ],
        );
      }
      const all = await admin.verify(a);
      expect(all.characters).toMatchObject([{ ok: true }]);
      expect(all.transactions.broken).toEqual([
        { txId: tx, characterId: a, sums: [{ itemId: SWORD, sum: 1 }] },
      ]);
      const bad = cli(['verify']);
      expect(bad.status).toBe(1);
      expect(bad.stdout).toContain(`shared chest of account ${account.slice(0, 8)}`);
      expect(bad.stdout).toContain(`chest transaction ${tx}`);
    });

    it('a deleted character keeps its chest, a deleted account takes both with it', async () => {
      const { account, a, b } = await twins();
      const [herb = ''] = await give(repo, a, [[HERB, 9]]);
      const view = await open(repo, a);
      committed(
        await repo.apply(moveInput(a, view, view.own, 'chest_put', put(herb, 'bag:0', 'chest:1'))),
      );
      expect((await characters.softDelete(account, a, () => 'ok')).ok).toBe(true);
      expect((await admin.chestsOf(a))?.own?.items).toHaveLength(1);
      expect(await admin.verify(a)).toMatchObject({
        ok: true,
        characters: [{ character: { deletedAt: expect.any(Date) as Date } }],
      });
      await open(repo, b);
      await own.query('DELETE FROM account WHERE id = $1', [account]);
      const left = await own.query(
        `SELECT id::text FROM item_chest WHERE id = ANY($1) UNION ALL SELECT id::text FROM item_instance WHERE id = $2`,
        [[view.own.chestId, view.shared.chestId], herb],
      );
      expect(left).toEqual([]);
      expect(await harness.ledgerOf([a])).not.toEqual([]);
    });
  });
});

describe.skipIf(!url)('7: migration 0018 over a database that is already in use', () => {
  it('keeps every row, checks new ones, and the older release still understands the tables', async () => {
    const own = await createOwnDatabase(url ?? '', 'ronnage_0018');
    const before = migrationsUpTo(17);
    const database = createDatabase(own.url);
    try {
      await database.migrate(before.dir);
      const [account, character, thing, tx] = Array.from({ length: 4 }, () => randomUUID()) as [
        string,
        string,
        string,
        string,
      ];
      await own.query(
        `INSERT INTO account (id, email, password_hash) VALUES ($1, 'a@b.test', 'x')`,
        [account],
      );
      await own.query(
        `INSERT INTO character (id, account_id, name, name_key, class_id, zone_id, x, z, hp, mp, currency, starter_kit_at)
         VALUES ($1, $2, 'Stary', 'stary', 'class.warden', 'zone.test', 1, 2, 10, 5, 70, now())`,
        [character, account],
      );
      const oldItem = `INSERT INTO item_instance (id, character_id, item_id, qty, slot, created_reason) VALUES ($1, $2, 'item.test_herb', $3, $4, 'loot')`;
      await own.query(oldItem, [thing, character, 5, 'bag:3']);
      await own.query(oldItem, [randomUUID(), character, 1, 'equip:chest']);
      const oldRow = `INSERT INTO item_ledger (tx_id, character_id, reason, op, instance_id, item_id, qty_delta, currency_delta, to_slot)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`;
      await own.query(oldRow, [
        tx,
        character,
        'loot',
        'create',
        thing,
        'item.test_herb',
        6,
        0,
        'bag:3',
      ]);
      await own.query(oldRow, [tx, character, 'loot', 'currency', null, null, 0, 70, null]);
      expect(
        await sqlState(
          own.query(oldRow, [tx, character, 'chest_put', 'currency', null, null, 0, 1, null]),
        ),
      ).toBe('23514');
      const things = 'SELECT id, character_id, item_id, qty, slot FROM item_instance ORDER BY slot';
      const rows = 'SELECT id, tx_id, reason, op, item_id, qty_delta FROM item_ledger ORDER BY id';
      const old = [await own.query(things), await own.query(rows)];

      await database.migrate(MIGRATIONS_DIR);
      expect([await own.query(things), await own.query(rows)]).toEqual(old);
      expect(await own.query('SELECT DISTINCT chest_id FROM item_instance')).toEqual([
        { chest_id: null },
      ]);
      expect(
        await own.query(`SELECT conname, convalidated FROM pg_constraint WHERE NOT convalidated`),
      ).toEqual([{ conname: 'item_ledger_reason_ck', convalidated: false }]);

      // Every check and index refuses its bad row.
      const chest = `INSERT INTO item_chest (character_id, account_id, currency) VALUES ($1, $2, $3) RETURNING id`;
      expect(await sqlState(own.query(chest, [null, null, 0]))).toBe('23514');
      expect(await sqlState(own.query(chest, [character, account, 0]))).toBe('23514');
      expect(await sqlState(own.query(chest, [character, null, 1]))).toBe('23514');
      expect(await sqlState(own.query(chest, [null, account, -1]))).toBe('23514');
      const [ownChest] = await own.query<{ id: string }>(chest, [character, null, 0]);
      await own.query(chest, [null, account, 9]);
      expect(await sqlState(own.query(chest, [character, null, 0]))).toBe('23505');
      expect(await sqlState(own.query(chest, [null, account, 0]))).toBe('23505');
      const item = (characterId: string | null, chestId: string | null, slot: string) =>
        sqlState(
          own.query(
            `INSERT INTO item_instance (character_id, chest_id, item_id, qty, slot, created_reason) VALUES ($1, $2, 'item.test_herb', 1, $3, 'loot')`,
            [characterId, chestId, slot],
          ),
        );
      const id = ownChest?.id ?? '';
      for (const [who, where, slot] of [
        [character, id, 'bag:1'],
        [null, null, 'bag:1'],
        [character, null, 'chest:1'],
        [null, id, 'bag:1'],
        [null, id, 'equip:head'],
        [null, id, 'chest:01'],
        [null, id, 'chest:100'],
      ] as const) {
        expect(await item(who, where, slot), `${who} ${where} ${slot}`).toBe('23514');
      }
      expect(await item(null, randomUUID(), 'chest:1')).toBe('23503');
      expect(await item(null, id, 'chest:1')).toBe('ok');
      expect(await item(null, id, 'chest:1')).toBe('23505');
      for (const reason of ['chest_put', 'chest_take', 'chest_move']) {
        const row = [tx, character, reason, 'currency', null, null, 0, 0, null];
        expect(await sqlState(own.query(oldRow, row))).toBe('ok');
      }
      expect(
        await sqlState(
          own.query(oldRow, [tx, character, 'gift', 'currency', null, null, 0, 0, null]),
        ),
      ).toBe('23514');
      expect(await sqlState(own.query('UPDATE item_ledger SET chest_id = $1', [id]))).toBe('42501');

      // The statements of the release before: it does not know the new columns and still works.
      expect(await sqlState(own.query(oldItem, [randomUUID(), character, 2, 'bag:7']))).toBe('ok');
      expect(
        await own.query(
          'SELECT slot, qty FROM item_instance WHERE character_id = $1 ORDER BY slot',
          [character],
        ),
      ).toEqual([
        { slot: 'bag:3', qty: 5 },
        { slot: 'bag:7', qty: 2 },
        { slot: 'equip:chest', qty: 1 },
      ]);
    } finally {
      before.remove();
      await database.close();
      await own.drop();
    }
  });

  it('a statement slower than the limit of the pool does not stop the start; a broken one leaves no lock', async () => {
    const own = await createOwnDatabase(url ?? '', 'ronnage_slow');
    const copy = migrationsUpTo(18);
    const database = createDatabase(own.url);
    try {
      appendMigration(
        copy.dir,
        '0019_slow',
        'SELECT pg_sleep(6);--> statement-breakpoint\nCREATE TABLE slow (id int);',
      );
      const second = createDatabase(own.url);
      try {
        // The second server waits for the first one longer than five seconds too.
        await Promise.all([database.migrate(copy.dir), second.migrate(copy.dir)]);
      } finally {
        await second.close();
      }
      expect(await own.query('SELECT * FROM slow')).toEqual([]);
      appendMigration(copy.dir, '0020_broken', 'SELECT * FROM nowhere;');
      await expect(database.migrate(copy.dir)).rejects.toThrow();
      expect(
        await own.query(
          `SELECT 1 FROM pg_locks l JOIN pg_database d ON d.oid = l.database
           WHERE l.locktype = 'advisory' AND d.datname = current_database()`,
        ),
      ).toEqual([]);
      expect(await database.ping()).toBe(true);
    } finally {
      copy.remove();
      await database.close();
      await own.drop();
    }
  });
});
