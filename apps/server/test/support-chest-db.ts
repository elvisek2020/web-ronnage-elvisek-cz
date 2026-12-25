/** Chests on PostgreSQL, in a database of their own (chest.db.test.ts, chest-races.db.test.ts). */
import { randomBytes, randomUUID } from 'node:crypto';
import type { ChestKind, InventoryOp } from '@ronnage/shared';
import { asc, inArray } from 'drizzle-orm';
import { pino, type Logger } from 'pino';
import type { AccountRepository } from '../src/auth/types';
import type { CharacterRepository } from '../src/characters/types';
import type {
  InventoryAdminRepository,
  InventoryRepository,
  LedgerReason,
} from '../src/inventory/types';
import {
  createAccountRepository,
  createCharacterRepository,
  createDatabase,
  createInventoryAdminRepository,
  createInventoryRepository,
  type Database,
  schema,
} from '../src/persistence';
import { CHEST_CASE_RULES, moveInput, open, type ChestRepoHarness } from './chest-repository-cases';
import { createOwnDatabase, MIGRATIONS_DIR, type OwnDatabase } from './support-db';
import { testEmail } from './support-http';

export interface ChestDatabase {
  readonly own: OwnDatabase;
  readonly database: Database;
  readonly accounts: AccountRepository;
  readonly characters: CharacterRepository;
  readonly repo: InventoryRepository;
  readonly admin: InventoryAdminRepository;
  readonly harness: ChestRepoHarness;
  /** Codes of every database error a transaction logged; empty it before a test. */
  readonly failures: string[];
  /** For a second repository that reports into `failures` too. */
  readonly logger: Logger;
  newAccount(): Promise<string>;
  newCharacter(accountId: string): Promise<string>;
  /** Two characters of one new account. */
  twins(): Promise<{ account: string; a: string; b: string }>;
  close(): Promise<void>;
}

export async function createChestDatabase(url: string, prefix: string): Promise<ChestDatabase> {
  const own = await createOwnDatabase(url, prefix);
  const database = createDatabase(own.url);
  await database.migrate(MIGRATIONS_DIR);
  const accounts = createAccountRepository(database.db);
  const characters = createCharacterRepository(database.db);
  const failures: string[] = [];
  const logger = pino(
    { level: 'error' },
    {
      write(line: string) {
        const { err } = JSON.parse(line) as { err?: { code?: string; message?: string } };
        failures.push(err?.code ?? err?.message ?? line);
      },
    },
  );
  const repo = createInventoryRepository(database.db, CHEST_CASE_RULES, { logger });

  async function newAccount(): Promise<string> {
    const result = await accounts.create({ email: testEmail('dbchest'), passwordHash: 'x' });
    if (!result.ok) throw new Error('account not created');
    return result.account.id;
  }
  async function newCharacter(accountId: string): Promise<string> {
    const name = [...randomBytes(12)].map((byte) => 'abcdefghijklmnop'[byte % 16]).join('');
    const result = await characters.create(
      {
        accountId,
        name,
        nameKey: name,
        classId: 'class.warden',
        zoneId: 'zone.greenhollow',
        x: 1,
        z: 2,
        hp: 10,
        mp: 5,
      },
      1000,
    );
    if (!result.ok) throw new Error(`character not created: ${result.reason}`);
    return result.character.id;
  }
  return {
    own,
    database,
    accounts,
    characters,
    repo,
    admin: createInventoryAdminRepository(database.db),
    failures,
    logger,
    newAccount,
    newCharacter,
    async twins() {
      const account = await newAccount();
      return { account, a: await newCharacter(account), b: await newCharacter(account) };
    },
    harness: {
      repo,
      newAccount,
      newCharacter,
      missingCharacter: () => Promise.resolve(randomUUID()),
      ledgerOf: (ids) =>
        database.db
          .select()
          .from(schema.itemLedger)
          .where(inArray(schema.itemLedger.characterId, [...ids]))
          .orderBy(asc(schema.itemLedger.id)),
    },
    async close() {
      await database.close();
      await own.drop();
    },
  };
}

export const moveThing = (instanceId: string, from: string, to: string): InventoryOp[] => [
  { op: 'move', instanceId, from, to },
];

export const countBy = <T>(list: readonly T[], keyOf: (item: T) => string) => {
  const counts: Record<string, number> = {};
  for (const item of list) counts[keyOf(item)] = (counts[keyOf(item)] ?? 0) + 1;
  return counts;
};

type View = Awaited<ReturnType<typeof open>>;

/** A move planned on what lies there now; planned again when somebody was faster (`again`). */
export async function withRetry(
  repo: InventoryRepository,
  who: string,
  kind: ChestKind,
  plan: (view: View) => { reason: LedgerReason; ops: InventoryOp[] } | null,
  again: readonly string[] = ['chest_conflict'],
): Promise<{ done: boolean; retries: number }> {
  for (let retries = 0; retries < 200; retries++) {
    const view = await open(repo, who);
    const wanted = plan(view);
    if (!wanted) return { done: false, retries };
    const result = await repo.apply(moveInput(who, view, view[kind], wanted.reason, wanted.ops));
    if (result.ok) return { done: true, retries };
    if (!again.includes(result.reason)) throw new Error(`${result.reason} ${result.detail}`);
  }
  throw new Error('never got its turn');
}
