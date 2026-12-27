/**
 * V3 (ADR 0097): the buckles on PostgreSQL, in a database of their own. The rules of one step run in inventory-repository-cases.ts against both
 * repositories; here is what only a database can do: checks, a lost answer to the commit, any order of steps with broken connections, migration 0023 over
 * the state of 0022, and what the operator sees. Needs a disposable PostgreSQL: `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { randomUUID } from 'node:crypto';
import { EQUIP_SLOTS, type EquipSlot } from '@ronnage/content-schema';
import { buckleStepOf, type InventorySnapshot } from '@ronnage/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { InventoryMutationInput } from '../src/inventory/types';
import { createDatabase, createInventoryRepository, schema } from '../src/persistence';
import { caseRng, CHEST_CASE_RULES, committed, give } from './chest-repository-cases';
import { type ChestDatabase, createChestDatabase } from './support-chest-db';
import { createOwnDatabase, MIGRATIONS_DIR, migrationsUpTo } from './support-db';
import { createSlowLine } from './support-slow-line';

const url = process.env.DATABASE_URL;
const PELT = 'item.test_pelt';
const STEPS = [
  { gold: 25, grains: 1 },
  { gold: 55, grains: 2 },
  { gold: 120, grains: 3 },
];

describe.skipIf(!url)('buckles on PostgreSQL', () => {
  let db: ChestDatabase;
  beforeAll(async () => {
    db = await createChestDatabase(url ?? '', 'ronnage_buckles');
  });
  afterAll(() => db.close());
  beforeEach(() => {
    db.failures.length = 0;
  });

  /** One step planned on what the character has now. */
  function step(
    characterId: string,
    { revision, items }: InventorySnapshot,
    buckle: { slot: EquipSlot; step: number },
  ): InventoryMutationInput {
    const { gold, grains } = STEPS[buckle.step - 1]!;
    let missing = grains;
    const removes = items
      .filter(({ itemId }) => itemId === PELT)
      .flatMap(({ instanceId, qty }) => {
        const taken = Math.min(missing, qty);
        missing -= taken;
        return taken > 0 ? [{ op: 'remove' as const, instanceId, qty: taken }] : [];
      });
    return {
      characterId,
      reason: 'temper',
      expectedRevision: revision,
      ops: [{ op: 'currency', delta: -gold }, ...removes],
      sourceRef: `buckle:${buckle.slot}:${buckle.step}`,
      buckle,
    };
  }
  const load = async (id: string) => (await db.repo.load(id, []))!;
  const hero = async (gold: number, pelts: readonly number[]) => {
    const id = await db.newCharacter(await db.newAccount());
    await give(
      db.repo,
      id,
      pelts.map((qty) => [PELT, qty]),
      gold,
    );
    return id;
  };

  it('the table refuses places and steps nobody has, and goes with its character', async () => {
    const id = await hero(1, [1]);
    const insert = (slot: string, n: number) =>
      db.own.query('INSERT INTO character_buckle (character_id, slot, step) VALUES ($1, $2, $3)', [
        id,
        slot,
        n,
      ]);
    for (const [slot, n] of [
      ['tail', 1],
      ['head', 0],
      ['head', 10],
    ] as const)
      await expect(insert(slot, n)).rejects.toMatchObject({ code: '23514' });
    await insert('head', 9);
    await expect(insert('head', 1)).rejects.toMatchObject({ code: '23505' });
    await db.database.db.delete(schema.character).where(eq(schema.character.id, id));
    expect(
      await db.own.query('SELECT 1 FROM character_buckle WHERE character_id = $1', [id]),
    ).toEqual([]);
  });

  it('a lost answer to the commit: paid once, the same press again is a conflict', async () => {
    const id = await hero(100, [5]);
    const line = await createSlowLine(db.own.url);
    const far = createDatabase(line.url);
    const repo = createInventoryRepository(far.db, CHEST_CASE_RULES, { logger: db.logger });
    try {
      const input = step(id, await load(id), { slot: 'chest', step: 1 });
      const lost = line.loseAnswerTo('commit');
      expect(await repo.apply(input)).toEqual({ ok: false, reason: 'db_error' });
      await lost;
      expect(await load(id)).toMatchObject({ currency: 75, buckles: { chest: 1 } });
      expect(await repo.apply(input)).toMatchObject({ ok: false, reason: 'conflict' });
      expect(await load(id)).toMatchObject({ currency: 75, buckles: { chest: 1 } });
      expect(await db.admin.verify(id)).toMatchObject({ ok: true });
    } finally {
      await far.close();
      await line.close();
    }
  });

  it.each([1, 2, 3])(
    'any order of steps with lost answers and broken connections: paid = the steps that are there (seed %i)',
    async (seed) => {
      const rng = caseRng(seed);
      const start = { gold: 7 * 200 + 5, grains: 45 };
      const id = await hero(start.gold, [20, 25]);
      const line = await createSlowLine(db.own.url);
      const far = createDatabase(line.url, { queryTimeoutMs: 1000 });
      const repo = createInventoryRepository(far.db, CHEST_CASE_RULES, { logger: db.logger });
      try {
        for (let round = 0; round < 60; round++) {
          const now = await load(id);
          const slot = rng.pick(EQUIP_SLOTS);
          const next = buckleStepOf(now.buckles, slot) + 1;
          const wanted = rng.int(0, 4) === 0 ? rng.int(1, 3) : next;
          if (wanted > STEPS.length) continue;
          const input = step(id, now, { slot, step: wanted });
          const lost = rng.int(0, 3) === 0 ? line.loseAnswerTo('commit') : null;
          // Two hands at the same time, on the same picture.
          const [one, two] = await Promise.all([repo.apply(input), db.repo.apply(input)]);
          if (lost && one.ok === false && one.reason === 'db_error') await lost;
          expect([one, two].filter((result) => result.ok).length).toBeLessThanOrEqual(1);
          if (wanted !== next) expect(await load(id)).toEqual(now);
        }
        const { buckles, currency, items } = await load(id);
        const steps = EQUIP_SLOTS.map((slot) => buckleStepOf(buckles, slot));
        const paid = (what: 'gold' | 'grains') =>
          steps.reduce((sum, n) => sum + STEPS.slice(0, n).reduce((s, p) => s + p[what], 0), 0);
        expect(steps.reduce((a, b) => a + b, 0)).toBeGreaterThan(5);
        expect(start.gold - currency).toBe(paid('gold'));
        expect(start.grains - items.reduce((sum, { qty }) => sum + qty, 0)).toBe(paid('grains'));
        const rows = await db.harness.ledgerOf([id]);
        const spent = rows.filter(({ reason, op }) => reason === 'temper' && op === 'currency');
        expect(spent).toHaveLength(steps.reduce((a, b) => a + b, 0));
        expect(await db.admin.verify(id)).toMatchObject({ ok: true });
      } finally {
        await far.close();
        await line.close();
      }
    },
  );

  it('the operator sees the steps, and the gold as money taken out of the game', async () => {
    const since = new Date(Date.now() - 1000);
    const id = await hero(100, [5]);
    committed(await db.repo.apply(step(id, await load(id), { slot: 'legs', step: 1 })));
    expect(await db.admin.snapshot(id)).toMatchObject({ currency: 75, buckles: { legs: 1 } });
    const { flows } = await db.admin.economy(since);
    const temper = flows.find(({ reason }) => reason === 'temper');
    expect(temper?.in).toBe(0);
    expect(temper?.out).toBeGreaterThanOrEqual(25);
  });

  it('0023 goes over a ledger of 0022, keeps every row and only then takes `temper`', async () => {
    const own = await createOwnDatabase(url ?? '', 'ronnage_buckles_0022');
    const older = migrationsUpTo(22);
    const database = createDatabase(own.url);
    try {
      await database.migrate(older.dir);
      const row = (reason: string) =>
        own.query(
          'INSERT INTO item_ledger (tx_id, character_id, reason, op, currency_delta) VALUES ($1, $2, $3, $4, $5)',
          [randomUUID(), randomUUID(), reason, 'currency', 1],
        );
      await row('loot');
      await row('chest_move');
      await expect(row('temper')).rejects.toMatchObject({ code: '23514' });
      await database.migrate(MIGRATIONS_DIR);
      await row('temper');
      await expect(row('gift')).rejects.toMatchObject({ code: '23514' });
      const kept = await own.query<{ reason: string }>(
        'SELECT reason FROM item_ledger ORDER BY id',
      );
      expect(kept.map(({ reason }) => reason)).toEqual(['loot', 'chest_move', 'temper']);
      expect(await own.query('SELECT 1 FROM character_buckle')).toEqual([]);
    } finally {
      await database.close();
      older.remove();
      await own.drop();
    }
  });
});
