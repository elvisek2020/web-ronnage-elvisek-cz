/**
 * U1 (ADR 0106): AccountsAdminRepository on PostgreSQL with the shared cases, and what only a database can show: the clean-up agrees with
 * `leavesAt`, the game is never held up, real sign-ins give the right time. In a database of its own, because the cases count everybody.
 * Needs a disposable PostgreSQL: `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { randomUUID } from 'node:crypto';
import { characterNameKey } from '@ronnage/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createAccountsAdminRepository,
  createDatabase,
  createGuestRepository,
  createSessionRepository,
  type Database,
  type MemoryAccount,
  schema,
} from '../src/persistence';
import {
  ago,
  describeAccountsAdmin,
  key,
  newCharacter,
  newPerson,
  PEOPLE_NOW,
  PEOPLE_RULES,
} from './accounts-admin-cases';
import { createOwnDatabase, MIGRATIONS_DIR, type OwnDatabase } from './support-db';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('AccountsAdminRepository on PostgreSQL', () => {
  let own: OwnDatabase;
  let database: Database;

  beforeAll(async () => {
    own = await createOwnDatabase(url ?? '', 'ronnage_accounts');
    database = createDatabase(own.url);
    await database.migrate(MIGRATIONS_DIR);
  });
  afterAll(async () => {
    await database.close();
    await own.drop();
  });

  async function add(person: MemoryAccount): Promise<void> {
    const { db } = database;
    const { id: accountId, kind, email, emailVerifiedAt, role, createdAt, bannedUntil } = person;
    const passwordHash = kind === 'player' ? 'argon2-of-nothing' : '!';
    await db.insert(schema.account).values({
      ...{ id: accountId, kind, email, emailVerifiedAt, role, createdAt, bannedUntil },
      passwordHash,
    });
    for (const one of person.sessions) {
      const hashes = { tokenHash: randomUUID(), familyId: randomUUID() };
      await db.insert(schema.session).values({ ...one, ...hashes, accountId });
    }
    for (const mute of person.mutes) {
      const by = { kind: 'mute' as const, createdByLabel: 'cli' };
      await db.insert(schema.accountSanction).values({ ...mute, ...by, accountId });
    }
    const createdReason = 'loot' as const;
    for (const { items, chest, ...one } of person.characters) {
      const place = { zoneId: 'zone.test', x: 1, z: 1, hp: 1, mp: 1 };
      const nameKey = characterNameKey(one.name);
      await db.insert(schema.character).values({ ...one, ...place, nameKey, accountId });
      for (const item of items) {
        const owner = { characterId: one.id, createdReason };
        await db.insert(schema.itemInstance).values({ ...item, ...owner });
      }
      if (chest) await addChest({ characterId: one.id }, chest);
    }
    if (person.shared) {
      const { currency, items } = person.shared;
      await addChest({ accountId, currency }, items);
    }
    if (person.claimEndsAt) {
      await db.insert(schema.emailVerificationToken).values({
        ...{ tokenHash: randomUUID(), accountId, expiresAt: person.claimEndsAt },
        ...{ claimEmail: 'new@ronnage.test', claimPasswordHash: 'x' },
      });
    }
    if (person.isReported) {
      const reporter = newPerson({ kind: 'guest', createdAt: ago(0) });
      // A bot counts nowhere, so the reporter does not disturb the case.
      await add({ ...reporter, kind: 'bot' });
      await db.insert(schema.playerReport).values({
        ...{ reporterAccountId: reporter.id, targetAccountId: accountId },
        ...{ targetName: 'Host', category: 'other' },
      });
    }
  }

  async function addChest(
    owner: { characterId: string } | { accountId: string; currency: number },
    items: MemoryAccount['characters'][number]['items'],
  ) {
    const { db } = database;
    const [chest] = await db
      .insert(schema.itemChest)
      .values(owner)
      .returning({ id: schema.itemChest.id });
    for (const item of items) {
      const row = { ...item, chestId: chest?.id ?? null, createdReason: 'loot' as const };
      await db.insert(schema.itemInstance).values(row);
    }
  }

  const fresh = async () => {
    await database.db.delete(schema.account);
    return { repo: createAccountsAdminRepository(database.db, PEOPLE_RULES), add };
  };
  describeAccountsAdmin('cases', fresh);

  it('the clean-up takes a guest at the time the list says, not a minute sooner', async () => {
    const { repo } = await fresh();
    const guests = createGuestRepository(database.db);
    const character = (level: number, days: number) => [
      newCharacter({ createdAt: ago(10), updatedAt: ago(days), level }),
    ];
    const born = { kind: 'guest' as const, createdAt: ago(10) };
    const renewed = [key(10, { expiresAt: ago(2 - 30) })];
    const signedOut = [key(10, { expiresAt: ago(-28), revokedAt: ago(1) })];
    const people = [
      newPerson({ ...born, sessions: renewed, characters: character(4, 2) }),
      newPerson({ ...born, sessions: renewed, characters: character(1, 2) }),
      newPerson({ ...born, sessions: signedOut, characters: character(4, 1) }),
      newPerson({ ...born, sessions: signedOut, claimEndsAt: ago(-0.5) }),
      newPerson({ ...born, sessions: signedOut, characters: character(1, 5), isReported: true }),
      newPerson({ ...born, createdAt: ago(0.25), sessions: [], characters: [] }),
    ];
    for (const person of people) await add(person);
    for (const { id } of people) {
      const leavesAt = (await repo.show(id, PEOPLE_NOW))?.leavesAt?.getTime() ?? 0;
      const isTaken = async (atMs: number) => {
        const now = new Date(atMs);
        const noviceBefore = new Date(atMs - (PEOPLE_RULES.noviceKeepMs ?? 0));
        const found = await guests.removable({ now, noviceBefore }, 100);
        return found.some(({ accountId }) => accountId === id);
      };
      // Who may go already goes with the next pass; nobody asks what was true before his sign-out.
      const nowMs = PEOPLE_NOW.getTime();
      if (leavesAt > nowMs) expect(await isTaken(leavesAt - 60_000)).toBe(false);
      expect(await isTaken(Math.max(leavesAt, nowMs) + 60_000)).toBe(true);
    }
  });

  it('a renewed key moves the last sign-in: of a player by a new row, of a guest by its end', async () => {
    const { repo } = await fresh();
    const sessions = createSessionRepository(database.db);
    const soon = () => new Date(Date.now() + PEOPLE_RULES.refreshTokenTtlMs);
    const player = newPerson({ sessions: [key(20)] });
    const guest = newPerson({ kind: 'guest', sessions: [key(20)] });
    await add(player);
    await add(guest);
    const hashOf = async (accountId: string) => {
      const [row] = await database.db
        .select()
        .from(schema.session)
        .where(eq(schema.session.accountId, accountId));
      return row?.tokenHash ?? '';
    };
    // Whatever the real clock says, the key of the case still lives then.
    const at = new Date(0);
    const next = { tokenHash: randomUUID(), expiresAt: soon() };
    expect(await sessions.rotate(await hashOf(player.id), next, new Date())).toBe(true);
    expect(await sessions.extend(await hashOf(guest.id), soon(), at)).toBe(true);
    for (const { id } of [player, guest]) {
      const seen = (await repo.show(id, new Date()))?.lastLoginAt?.getTime() ?? 0;
      expect(Math.abs(Date.now() - seen)).toBeLessThan(60_000);
    }
  });

  it('waits for no lock of the game and writes nothing', async () => {
    const { repo } = await fresh();
    const character = newCharacter();
    const person = newPerson({ characters: [character], shared: { currency: 3, items: [] } });
    await add(person);
    await database.db.transaction(async (tx) => {
      await tx.select().from(schema.account).for('update');
      await tx.select().from(schema.character).for('update');
      await tx.select().from(schema.itemChest).for('update');
      const list = { kind: 'player', order: 'seen', query: null, offset: 0, limit: 5 } as const;
      expect(await repo.list(list, PEOPLE_NOW)).toMatchObject({ total: 1 });
      expect(await repo.show(person.id, PEOPLE_NOW)).toMatchObject({ shared: { currency: 3 } });
      const ref = { account: person.id, character: character.id };
      expect(await repo.items({ ...ref, place: 'bag' })).toMatchObject({ currency: 0 });
    });
  });
});
