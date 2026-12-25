/**
 * M6.5 (ADR 0083): a chest beside everything else that writes the same character, the same account and the same ledger,
 * answers that get lost, and migration 0018 stopped in the middle. Complements the eight tests of chest.db.test.ts.
 * Needs a disposable PostgreSQL: `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { readdirSync } from 'node:fs';
import { bagSlotKey, firstFreeBagSlot, type InventoryOp } from '@ronnage/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { InventoryMutationInput } from '../src/inventory/types';
import {
  createDatabase,
  createInventoryAdminRepository,
  createInventoryRepository,
  createQuestRepository,
} from '../src/persistence';
import {
  caseRng,
  CHEST_CASE_RULES,
  committed,
  expectSums,
  give,
  moneyOps,
  moveInput,
  open,
  randomMove,
} from './chest-repository-cases';
import { createChestDatabase, moveThing, withRetry, type ChestDatabase } from './support-chest-db';
import { createOwnDatabase, MIGRATIONS_DIR, migrationsUpTo } from './support-db';
import { createSlowLine } from './support-slow-line';

const url = process.env.DATABASE_URL;
const HERB = 'item.test_herb';
const SWORD = 'item.test_sword';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!url)('a chest beside everything else', () => {
  let db: ChestDatabase;
  beforeAll(async () => {
    db = await createChestDatabase(url ?? '', 'ronnage_chest_races');
  });
  afterAll(() => db.close());
  beforeEach(() => {
    db.failures.length = 0;
  });

  const deadlocks = () =>
    db.own.query<{ deadlocks: string }>(
      'SELECT deadlocks FROM pg_stat_database WHERE datname = current_database()',
    );
  const isClean = async (...characterIds: string[]) => {
    for (const id of characterIds) {
      const report = await db.admin.verify(id);
      expect(
        [...report.characters, ...report.chests].filter((entry) => !entry.ok),
        id,
      ).toEqual([]);
      expect(report).toMatchObject({ ok: true, transactions: { broken: [] } });
    }
  };

  it('one character does everything at once: loot, shop, hand-in, clothes, both chests, saves', async () => {
    const { repo, characters, harness, failures } = db;
    const { a, b } = await db.twins();
    const quests = createQuestRepository(db.database.db);
    await give(repo, a, [[HERB, 30]], 400);
    await give(repo, b, [[HERB, 20]], 100);
    const ROUNDS = 25;
    /** An ordinary mutation planned on the bag of now, again after a lost race. */
    const ordinary = async (
      plan: (
        bag: Awaited<ReturnType<typeof open>>['bag'],
      ) => Omit<InventoryMutationInput, 'characterId' | 'expectedRevision'> | null,
    ) => {
      for (let attempt = 0; attempt < 300; attempt++) {
        const bag = await repo.load(a, []);
        if (!bag) throw new Error('character missing');
        const wanted = plan(bag);
        if (!wanted) return;
        const result = await repo.apply({
          characterId: a,
          expectedRevision: bag.revision,
          ...wanted,
        });
        if (result.ok) return;
        if (result.reason !== 'conflict') throw new Error(`${result.reason} ${result.detail}`);
      }
      throw new Error('never got its turn');
    };
    const free = (items: Parameters<typeof firstFreeBagSlot>[0]) => {
      const slot = firstFreeBagSlot(items, CHEST_CASE_RULES.bagSlots);
      if (slot === null) throw new Error('bag full');
      return slot;
    };
    /** Onto a stack with room, otherwise a new one. */
    const gain = (bag: Awaited<ReturnType<typeof open>>['bag'], itemId: string): InventoryOp => {
      const stack = bag.items.find((item) => item.itemId === itemId && item.qty < 50);
      return stack
        ? { op: 'add', instanceId: stack.instanceId, qty: 1 }
        : { op: 'create', itemId, qty: 1, slot: free(bag.items) };
    };
    const repeat = async (task: (round: number) => Promise<unknown>) => {
      for (let round = 0; round < ROUNDS; round++) await task(round);
    };
    const [firstVersion] = await db.own.query<{ version: number }>(
      'SELECT version FROM character WHERE id = $1',
      [a],
    );
    let version = firstVersion!.version;
    const rngA = caseRng(31);
    const rngB = caseRng(32);
    await Promise.all([
      repeat((round) =>
        ordinary((bag) => ({
          reason: 'loot',
          lootKey: `room:${a}:${round}`,
          ops: [gain(bag, 'item.test_pelt')],
        })),
      ),
      repeat(() =>
        ordinary((bag) =>
          bag.currency < 3
            ? null
            : {
                reason: 'shop_buy',
                ops: [{ op: 'currency', delta: -3 }, gain(bag, HERB)],
              },
        ),
      ),
      repeat(async (round) => {
        const quest = { questId: `quest.test_${round}`, period: '', xp: 5, sp: 1 };
        await quests.saveActive(a, {
          insert: [{ questId: quest.questId, period: '', stage: 0, counts: {}, points: {} }],
        });
        await ordinary(() => ({
          reason: 'quest_reward',
          quest,
          ops: [{ op: 'currency', delta: 2 }],
        }));
        const saved = await characters.saveState({
          characterId: a,
          expectedVersion: version,
          zoneId: 'zone.greenhollow',
          x: round,
          z: 2,
          heading: 0,
          hp: 10,
          mp: 5,
          leftWorld: round === ROUNDS - 1,
          questXp: [{ questId: quest.questId, period: '' }],
        });
        if (!saved.ok) throw new Error(saved.reason);
        version = saved.version;
      }),
      repeat((round) =>
        ordinary((bag) => {
          const worn = bag.items.find((item) => item.slot === 'equip:right_hand');
          const spare = bag.items.find((item) => item.itemId === SWORD && item !== worn);
          if (worn)
            return {
              reason: 'unequip',
              ops: moveThing(worn.instanceId, worn.slot, free(bag.items)),
            };
          if (spare)
            return {
              reason: 'equip',
              ops: moveThing(spare.instanceId, spare.slot, 'equip:right_hand'),
            };
          return round > 0
            ? null
            : {
                reason: 'gm_grant',
                ops: [{ op: 'create', itemId: SWORD, qty: 1, slot: free(bag.items) }],
              };
        }),
      ),
      repeat((round) =>
        withRetry(
          repo,
          a,
          round % 2 === 0 ? 'own' : 'shared',
          (view) => {
            const bag = {
              ...view.bag,
              items: view.bag.items.filter((item) => !item.slot.startsWith('equip:')),
            };
            // `randomMove` looks for free places itself; worn things stay out of its reach.
            return randomMove({ ...view, bag }, round % 2 === 0 ? 'own' : 'shared', rngA);
          },
          ['conflict', 'chest_conflict'],
        ),
      ),
      repeat(() => withRetry(repo, b, 'shared', (view) => randomMove(view, 'shared', rngB))),
    ]);
    expect(failures).toEqual([]);
    expect(await deadlocks()).toEqual([{ deadlocks: '0' }]);
    await expectSums(harness, [a, b]);
    await isClean(a, b);
    const rows = await harness.ledgerOf([a]);
    expect(rows.filter((row) => row.reason === 'loot')).toHaveLength(ROUNDS);
    expect(rows.filter((row) => row.reason === 'quest_reward')).toHaveLength(ROUNDS);
    const log = await quests.load(a, { contractsSince: '2026-01-01' });
    expect([log.active, log.done.length, log.unpaid]).toEqual([[], ROUNDS, []]);
  });

  it('a character is deleted while its last move and one of the other character still run', async () => {
    const { repo, characters, harness, failures } = db;
    let refused = 0;
    for (let round = 0; round < 15; round++) {
      const { account, a, b } = await db.twins();
      const things = await give(
        repo,
        a,
        Array.from({ length: 6 }, (): [string, number] => [SWORD, 1]),
        90,
      );
      let view = await open(repo, a);
      committed(
        await repo.apply(
          moveInput(
            a,
            view,
            view.own,
            'chest_put',
            things.slice(0, 4).flatMap((id, i) => moveThing(id, bagSlotKey(i), `chest:${i}`)),
          ),
        ),
      );
      view = await open(repo, a);
      const [last, gone] = await Promise.all([
        repo.apply(
          moveInput(a, view, view.shared, 'chest_put', [
            ...moveThing(things[4]!, 'bag:4', 'chest:7'),
            ...moneyOps(90),
          ]),
        ),
        characters.softDelete(account, a, () => 'ok'),
        withRetry(repo, b, 'shared', ({ shared }) =>
          shared.currency < 90 ? null : { reason: 'chest_take', ops: moneyOps(-90) },
        ),
      ]);
      expect(gone.ok).toBe(true);
      if (!last.ok) refused++;
      // Before or after it: the move is whole, and what the character left stays where it was.
      const kept = await db.admin.chestsOf(a);
      expect(kept?.own?.items.map((item) => item.instanceId)).toEqual(things.slice(0, 4));
      expect((await open(repo, b)).shared.items).toHaveLength(last.ok ? 1 : 0);
      await expectSums(harness, [a, b]);
      await isClean(a, b);
    }
    expect(refused).toBe(0);
    expect(failures).toEqual([]);
  });

  it('entering for the first time and opening at once: one starter kit, one chest', async () => {
    const { repo, harness, failures } = db;
    const kit: Array<Extract<InventoryOp, { op: 'create' }>> = [
      { op: 'create', itemId: SWORD, qty: 1, slot: 'equip:right_hand' },
      { op: 'create', itemId: HERB, qty: 5, slot: 'bag:0' },
    ];
    for (let round = 0; round < 10; round++) {
      const { a, b } = await db.twins();
      await Promise.all([a, b, a, b].flatMap((who) => [repo.openChests(who), repo.load(who, kit)]));
      const views = await Promise.all([a, b].map((who) => open(repo, who)));
      expect(views.map((view) => [view.bag.revision, view.bag.items.length])).toEqual([
        [1, 2],
        [1, 2],
      ]);
      await expectSums(harness, [a, b]);
    }
    expect(failures).toEqual([]);
  });

  describe('a lost answer', () => {
    it('to the commit: done once; the same move again is a conflict, not a second one', async () => {
      const { a, b } = await db.twins();
      const [herb = ''] = await give(db.repo, a, [[HERB, 9]], 50);
      const line = await createSlowLine(db.own.url);
      const far = createDatabase(line.url);
      const repo = createInventoryRepository(far.db, CHEST_CASE_RULES, { logger: db.logger });
      try {
        const before = await open(repo, a);
        const input = moveInput(a, before, before.shared, 'chest_put', [
          ...moveThing(herb, 'bag:0', 'chest:3'),
          ...moneyOps(20),
        ]);
        const lost = line.loseAnswerTo('commit');
        expect(await repo.apply(input)).toEqual({ ok: false, reason: 'db_error' });
        await lost;
        expect(db.failures).toHaveLength(1);
        const after = await open(repo, a);
        expect([after.bag.revision, after.bag.currency, after.bag.items]).toEqual([
          before.bag.revision + 1,
          30,
          [],
        ]);
        expect(after.shared).toMatchObject({ revision: before.shared.revision + 1, currency: 20 });
        expect(after.shared.items).toMatchObject([{ instanceId: herb, slot: 'chest:3', qty: 9 }]);
        expect(await repo.apply(input)).toMatchObject({ ok: false, reason: 'conflict' });
        // The other character got it meanwhile: the first one is told that the chest changed.
        committed(
          await db.repo.apply(
            moveInput(b, await open(db.repo, b), after.shared, 'chest_take', moneyOps(-20)),
          ),
        );
        expect(
          await repo.apply(moveInput(a, after, after.shared, 'chest_take', moneyOps(-20))),
        ).toMatchObject({ ok: false, reason: 'chest_conflict' });
        await expectSums(db.harness, [a, b]);
        await isClean(a);
      } finally {
        await far.close();
        await line.close();
      }
    });

    it('in the middle, and none to the rollback either: nothing half done appears later', async () => {
      const { a, b } = await db.twins();
      const [herb = ''] = await give(db.repo, a, [[HERB, 9]], 50);
      await give(db.repo, b, [[HERB, 1]]);
      const impatient = createDatabase(db.own.url, { queryTimeoutMs: 300 });
      const repo = createInventoryRepository(impatient.db, CHEST_CASE_RULES, { logger: db.logger });
      try {
        const before = await open(repo, a);
        const input = moveInput(a, before, before.shared, 'chest_put', [
          ...moveThing(herb, 'bag:0', 'chest:3'),
          ...moneyOps(20),
        ]);
        await db.database.db.transaction(async (tx) => {
          // The things are moved, the ledger has to wait: longer than the move and its rollback have time.
          await tx.execute(sql`LOCK TABLE item_ledger IN SHARE MODE`);
          expect(await repo.apply(input)).toEqual({ ok: false, reason: 'db_error' });
        });
        await sleep(300);
        // Somebody else on the same pool commits.
        const other = await open(repo, b);
        committed(
          await repo.apply({
            characterId: b,
            reason: 'gm_grant',
            expectedRevision: other.bag.revision,
            ops: [{ op: 'currency', delta: 1 }],
          }),
        );
        expect(await open(db.repo, a)).toEqual(before);
        await expectSums(db.harness, [a, b]);
        await isClean(a, b);
        committed(await repo.apply(input));
        await expectSums(db.harness, [a, b]);
      } finally {
        await impatient.close();
      }
    });

    it('opening waits for a move of the character that is still being written, and shows it', async () => {
      const { a } = await db.twins();
      const [herb = ''] = await give(db.repo, a, [[HERB, 9]]);
      const before = await open(db.repo, a);
      const settled: string[] = [];
      const seen = await db.database.db.transaction(async (tx) => {
        await tx.execute(sql`LOCK TABLE item_ledger IN SHARE MODE`);
        const move = db.repo
          .apply(moveInput(a, before, before.own, 'chest_put', moveThing(herb, 'bag:0', 'chest:0')))
          .then((result) => settled.push(result.ok ? 'moved' : result.reason));
        await sleep(100);
        const opened = open(db.repo, a).then((view) => {
          settled.push('opened');
          return view;
        });
        await sleep(200);
        expect(settled).toEqual([]);
        return { move, opened };
      });
      await seen.move;
      const view = await seen.opened;
      expect([...settled].sort()).toEqual(['moved', 'opened']);
      expect([view.bag.items, view.own.items.length]).toEqual([[], 1]);
    });
  });
});

describe.skipIf(!url)('migration 0018 over many rows', () => {
  it('stopped in the middle it leaves nothing; then two servers at once, then once more', async () => {
    const own = await createOwnDatabase(url ?? '', 'ronnage_0018_many');
    const old = migrationsUpTo(17);
    const database = createDatabase(own.url);
    const second = createDatabase(own.url);
    try {
      await database.migrate(old.dir);
      await own.query(`
        INSERT INTO account (id, email, password_hash)
        SELECT gen_random_uuid(), 'many' || n || '@example.test', 'x' FROM generate_series(1, 400) n`);
      await own.query(`
        INSERT INTO character (account_id, name, name_key, class_id, zone_id, x, z, hp, mp, currency, starter_kit_at)
        SELECT id, 'n' || md5(id::text), 'n' || md5(id::text), 'class.warden', 'zone.test', 1, 2, 10, 5, 5, now() FROM account`);
      // Forty stacks each, looted in three parts, and five pieces of gold.
      await own.query(`
        INSERT INTO item_instance (character_id, item_id, qty, slot, created_reason)
        SELECT id, 'item.test_' || n % 7, 3, 'bag:' || n, 'loot' FROM character, generate_series(0, 39) n`);
      await own.query(`
        INSERT INTO item_ledger (tx_id, character_id, reason, op, instance_id, item_id, qty_delta, to_slot)
        SELECT gen_random_uuid(), character_id, 'loot', 'qty', id, item_id, 1, slot FROM item_instance, generate_series(1, 3)`);
      await own.query(`
        INSERT INTO item_ledger (tx_id, character_id, reason, op, currency_delta)
        SELECT gen_random_uuid(), id, 'loot', 'currency', 5 FROM character`);
      const picture = () =>
        own.query(`
          SELECT 'thing' AS what, count(*) AS n, md5(string_agg(id::text || character_id || item_id || qty || slot || updated_at, ',' ORDER BY id)) AS sum FROM item_instance
          UNION ALL
          SELECT 'row', count(*), md5(string_agg(id::text || tx_id || character_id || reason || op || qty_delta || currency_delta || created_at, ',' ORDER BY id)) FROM item_ledger`);
      const schemaOf = () =>
        own.query(`
          SELECT conrelid::regclass::text AS place, conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
          WHERE conrelid IN ('item_instance'::regclass, 'item_ledger'::regclass)
          UNION ALL SELECT tablename, indexname, indexdef FROM pg_indexes WHERE tablename LIKE 'item_%'
          UNION ALL SELECT table_name, column_name, data_type || is_nullable FROM information_schema.columns WHERE table_name LIKE 'item_%'
          ORDER BY 1, 2`);
      const migrations = readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql')).length;
      const applied = () =>
        own.query('SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations');
      const before = [await picture(), await schemaOf()];
      expect(before[0]).toMatchObject([{ n: '16000' }, { n: '48400' }]);

      // A backup (`pg_dump`) reads the ledger: the migration has made its table and waits there. Then it is killed.
      const reader = createDatabase(own.url);
      try {
        await reader.db.transaction(async (tx) => {
          await tx.execute(sql`SELECT 1 FROM item_ledger LIMIT 1`);
          const stopped = expect(database.migrate(MIGRATIONS_DIR)).rejects.toThrow();
          let killed: unknown[] = [];
          for (let i = 0; i < 200 && killed.length === 0; i++) {
            await sleep(20);
            killed = await own.query(
              `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
               WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%alter table "item_ledger" drop%'`,
            );
          }
          expect(killed).toHaveLength(1);
          await stopped;
        });
      } finally {
        await reader.close();
      }
      expect([await picture(), await schemaOf()]).toEqual(before);
      expect(await applied()).toEqual([{ n: 18 }]);

      await Promise.all([database.migrate(MIGRATIONS_DIR), second.migrate(MIGRATIONS_DIR)]);
      expect(await applied()).toEqual([{ n: migrations }]);
      const after = await schemaOf();
      await database.migrate(MIGRATIONS_DIR);
      // The release before starts again on the new tables: its list of migrations is shorter, nothing happens.
      await second.migrate(old.dir);
      expect(await applied()).toEqual([{ n: migrations }]);
      expect(await schemaOf()).toEqual(after);
      expect(await picture()).toEqual(before[0]);

      const report = await createInventoryAdminRepository(database.db).verify();
      expect(report).toMatchObject({ ok: true, chests: [] });
      expect(report.characters).toHaveLength(400);
    } finally {
      old.remove();
      await second.close();
      await database.close();
      await own.drop();
    }
  });
});
