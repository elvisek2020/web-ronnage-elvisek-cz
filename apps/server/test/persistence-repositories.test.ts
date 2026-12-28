/**
 * One contract suite for both repository implementations (docs/milestones/M1.md §4): the
 * in-memory ones always, the Drizzle ones only with a disposable PostgreSQL
 * (`DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountRepository, SessionRepository } from '../src/auth/types';
import type {
  CharacterRepository,
  ChooseNameDecision,
  NewCharacterInput,
} from '../src/characters/types';
import {
  createAccountRepository,
  createCharacterRepository,
  createDatabase,
  createMemoryAccountRepository,
  createMemoryCharacterRepository,
  createMemorySessionRepository,
  createSessionRepository,
  type Database,
} from '../src/persistence';
import { testEmail } from './support-http';

interface Repositories {
  accounts: AccountRepository;
  sessions: SessionRepository;
  characters: CharacterRepository;
}

const url = process.env.DATABASE_URL;
const migrations = fileURLToPath(new URL('../drizzle', import.meta.url));

/** Random letters-only name (unique across reruns against the same database). */
function uniqueName(): string {
  const letters = [...randomBytes(10)].map((b) => String.fromCharCode(97 + (b % 26))).join('');
  return `T${letters}`;
}

function characterInput(accountId: string, name = uniqueName()): NewCharacterInput {
  return {
    accountId,
    name,
    nameKey: name.toLocaleLowerCase('cs'),
    classId: 'class.warden',
    zoneId: 'zone.test_meadow',
    x: 50,
    z: 50,
    hp: 120,
    mp: 40,
  };
}

const hour = 3_600_000;

function repositoryContract(label: string, setup: () => Repositories) {
  describe(`${label} repositories`, () => {
    let repos: Repositories;
    beforeAll(() => {
      repos = setup();
    });

    async function newAccount() {
      const created = await repos.accounts.create({ email: testEmail('repo'), passwordHash: 'h' });
      if (!created.ok) throw new Error('account create failed');
      return created.account;
    }

    describe('accounts', () => {
      it('creates and finds by e-mail and id; unknown and malformed ids are null', async () => {
        const email = testEmail('repo');
        const created = await repos.accounts.create({ email, passwordHash: 'hash-1' });
        if (!created.ok) throw new Error('create failed');
        expect(created.account).toMatchObject({ email, passwordHash: 'hash-1', bannedUntil: null });
        expect(await repos.accounts.findByEmail(email)).toEqual(created.account);
        expect(await repos.accounts.findById(created.account.id)).toEqual(created.account);
        expect(await repos.accounts.findByEmail(testEmail('nobody'))).toBeNull();
        expect(await repos.accounts.findById(randomUUID())).toBeNull();
        expect(await repos.accounts.findById('not-a-uuid')).toBeNull();
      });

      it('reports email_taken for a duplicate (case-insensitive index)', async () => {
        const email = testEmail('repo');
        await repos.accounts.create({ email, passwordHash: 'h' });
        expect(await repos.accounts.create({ email, passwordHash: 'h' })).toEqual({
          ok: false,
          reason: 'email_taken',
        });
        expect(
          await repos.accounts.create({ email: email.toUpperCase(), passwordHash: 'h' }),
        ).toEqual({ ok: false, reason: 'email_taken' });
      });
    });

    describe('sessions', () => {
      it('inserts, finds, rotates once into the same family, revokes the family', async () => {
        const account = await newAccount();
        const familyId = randomUUID();
        const now = new Date();
        const tokenHash = `hash-${randomUUID()}`;
        await repos.sessions.insert({
          tokenHash,
          accountId: account.id,
          familyId,
          expiresAt: new Date(now.getTime() + hour),
          credentialsEpoch: 0,
        });
        expect(await repos.sessions.findByHash(tokenHash)).toMatchObject({
          tokenHash,
          accountId: account.id,
          familyId,
          rotatedAt: null,
          revokedAt: null,
        });

        const successor = `hash-${randomUUID()}`;
        const expiresAt = new Date(now.getTime() + 2 * hour);
        expect(
          await repos.sessions.rotate(tokenHash, { tokenHash: successor, expiresAt }, now),
        ).toBe(true);
        expect((await repos.sessions.findByHash(tokenHash))?.rotatedAt?.getTime()).toBe(
          now.getTime(),
        );
        expect(await repos.sessions.findByHash(successor)).toMatchObject({
          accountId: account.id,
          familyId,
          rotatedAt: null,
        });
        expect(
          await repos.sessions.rotate(
            tokenHash,
            { tokenHash: `hash-${randomUUID()}`, expiresAt },
            now,
          ),
        ).toBe(false);

        await repos.sessions.revokeFamily(familyId, now);
        expect((await repos.sessions.findByHash(tokenHash))?.revokedAt).not.toBeNull();
        expect((await repos.sessions.findByHash(successor))?.revokedAt).not.toBeNull();
        expect(
          await repos.sessions.rotate(
            successor,
            { tokenHash: `hash-${randomUUID()}`, expiresAt },
            now,
          ),
        ).toBe(false);
      });

      it('lets exactly one of several concurrent rotations win', async () => {
        const account = await newAccount();
        const tokenHash = `hash-${randomUUID()}`;
        const familyId = randomUUID();
        const expiresAt = new Date(Date.now() + hour);
        await repos.sessions.insert({
          tokenHash,
          accountId: account.id,
          familyId,
          expiresAt,
          credentialsEpoch: 0,
        });
        const successors = Array.from({ length: 5 }, () => `hash-${randomUUID()}`);
        const results = await Promise.all(
          successors.map((hash) =>
            repos.sessions.rotate(tokenHash, { tokenHash: hash, expiresAt }, new Date()),
          ),
        );
        expect(results.filter(Boolean)).toHaveLength(1);
        const stored = await Promise.all(successors.map((hash) => repos.sessions.findByHash(hash)));
        expect(stored.filter((row) => row !== null)).toHaveLength(1);
      });

      it('extend moves the end of a living row and of no other (G1)', async () => {
        const account = await newAccount();
        const now = new Date();
        const soon = new Date(now.getTime() + 1000);
        const later = new Date(now.getTime() + hour);
        const insert = async (expiresAt: Date) => {
          const tokenHash = `hash-${randomUUID()}`;
          const familyId = randomUUID();
          await repos.sessions.insert({
            tokenHash,
            accountId: account.id,
            familyId,
            expiresAt,
            credentialsEpoch: 0,
          });
          return { tokenHash, familyId };
        };
        const endOf = async (tokenHash: string) =>
          (await repos.sessions.findByHash(tokenHash))?.expiresAt.getTime();

        const { tokenHash } = await insert(soon);
        expect(await repos.sessions.extend(tokenHash, later, now)).toBe(true);
        // The same value stays good: whoever lost the answer simply asks again.
        expect(await repos.sessions.extend(tokenHash, later, now)).toBe(true);
        expect(await repos.sessions.findByHash(tokenHash)).toMatchObject({
          rotatedAt: null,
          revokedAt: null,
          expiresAt: later,
        });

        const rotated = await insert(soon);
        const successor = { tokenHash: `hash-${randomUUID()}`, expiresAt: soon };
        await repos.sessions.rotate(rotated.tokenHash, successor, now);
        const revoked = await insert(soon);
        await repos.sessions.revokeFamily(revoked.familyId, now);
        const expired = await insert(now);
        for (const dead of [rotated, revoked, expired]) {
          const before = await endOf(dead.tokenHash);
          expect(await repos.sessions.extend(dead.tokenHash, later, now)).toBe(false);
          expect(await endOf(dead.tokenHash)).toBe(before);
        }
        expect(await repos.sessions.extend('unknown', later, now)).toBe(false);
      });

      it('deleteExpired removes only expired rows of that account', async () => {
        const account = await newAccount();
        const other = await newAccount();
        const now = new Date();
        const rows = {
          expired: `hash-${randomUUID()}`,
          live: `hash-${randomUUID()}`,
          otherExpired: `hash-${randomUUID()}`,
        };
        await repos.sessions.insert({
          tokenHash: rows.expired,
          accountId: account.id,
          familyId: randomUUID(),
          expiresAt: new Date(now.getTime() - 1000),
          credentialsEpoch: 0,
        });
        await repos.sessions.insert({
          tokenHash: rows.live,
          accountId: account.id,
          familyId: randomUUID(),
          expiresAt: new Date(now.getTime() + hour),
          credentialsEpoch: 0,
        });
        await repos.sessions.insert({
          tokenHash: rows.otherExpired,
          accountId: other.id,
          familyId: randomUUID(),
          expiresAt: new Date(now.getTime() - 1000),
          credentialsEpoch: 0,
        });
        await repos.sessions.deleteExpired(account.id, now);
        expect(await repos.sessions.findByHash(rows.expired)).toBeNull();
        expect(await repos.sessions.findByHash(rows.live)).not.toBeNull();
        expect(await repos.sessions.findByHash(rows.otherExpired)).not.toBeNull();
      });

      it('deleteStale removes what expired before the date, of everybody, rotated or not', async () => {
        const [first, second] = [await newAccount(), await newAccount()];
        const before = new Date('2020-01-02T00:00:00Z');
        const at = (hours: number) => new Date(before.getTime() + hours * hour);
        const insert = async (accountId: string, expiresAt: Date) => {
          const tokenHash = `hash-${randomUUID()}`;
          const familyId = randomUUID();
          const row = { tokenHash, accountId, familyId, expiresAt, credentialsEpoch: 0 };
          await repos.sessions.insert(row);
          return tokenHash;
        };
        const rotated = await insert(first.id, at(-2));
        const successor = { tokenHash: `hash-${randomUUID()}`, expiresAt: at(24) };
        await repos.sessions.rotate(rotated, successor, at(-3));
        const old = await insert(second.id, at(-1));
        const last = await insert(second.id, at(0));
        expect(await repos.sessions.deleteStale(before)).toBe(2);
        for (const gone of [rotated, old]) expect(await repos.sessions.findByHash(gone)).toBeNull();
        for (const kept of [successor.tokenHash, last])
          expect(await repos.sessions.findByHash(kept)).not.toBeNull();
      });
    });

    describe('characters', () => {
      it('creates with defaults, lists oldest first, finds only owned', async () => {
        const account = await newAccount();
        const input = characterInput(account.id);
        const created = await repos.characters.create(input, 2);
        if (!created.ok) throw new Error(`create failed: ${created.reason}`);
        expect(created.character).toMatchObject({
          accountId: account.id,
          name: input.name,
          classId: 'class.warden',
          level: 1,
          xp: 0,
          sp: 0,
          zoneId: 'zone.test_meadow',
          x: 50,
          z: 50,
          heading: 0,
          hp: 120,
          mp: 40,
          karma: 0,
          pkCount: 0,
          answer: null,
          answerRank: 0,
          version: 1,
        });
        expect(created.firstOfAccount).toBe(true); // M4.9: newcomer funnel
        const second = await repos.characters.create(characterInput(account.id), 2);
        if (!second.ok) throw new Error('second create failed');
        expect(second.firstOfAccount).toBe(false);
        const list = await repos.characters.listByAccount(account.id);
        expect(list.map((c) => c.id)).toEqual([created.character.id, second.character.id]);

        expect(await repos.characters.findOwned(account.id, created.character.id)).toEqual(
          created.character,
        );
        const stranger = await newAccount();
        expect(await repos.characters.findOwned(stranger.id, created.character.id)).toBeNull();
        expect(await repos.characters.findOwned(account.id, randomUUID())).toBeNull();
        expect(await repos.characters.findOwned(account.id, 'not-a-uuid')).toBeNull();
        expect(await repos.characters.listByAccount(stranger.id)).toEqual([]);
      });

      it('stores the appearance (M4.3), {} when absent, and saves never touch it', async () => {
        const account = await newAccount();
        const look = { body: 'slender', skin: 'olive', hair: 'long', outfit_color: 'sky' };
        const created = await repos.characters.create(
          { ...characterInput(account.id), appearance: look },
          2,
        );
        if (!created.ok) throw new Error('create failed');
        expect(created.character.appearance).toEqual(look);
        expect(
          (await repos.characters.findOwned(account.id, created.character.id))?.appearance,
        ).toEqual(look);
        const plain = await repos.characters.create(characterInput(account.id), 2);
        if (!plain.ok) throw new Error('create failed');
        expect(plain.character.appearance).toEqual({});

        const saved = await repos.characters.saveState({
          characterId: created.character.id,
          expectedVersion: 1,
          zoneId: 'zone.test_meadow',
          x: 1,
          z: 2,
          heading: 0,
          hp: 10,
          mp: 5,
          leftWorld: true,
        });
        expect(saved.ok).toBe(true);
        const list = await repos.characters.listByAccount(account.id);
        expect(list.map((c) => c.appearance)).toEqual([look, {}]);
      });

      it('enforces the per-account limit and the unique name key', async () => {
        const account = await newAccount();
        const other = await newAccount();
        const name = uniqueName();
        expect((await repos.characters.create(characterInput(account.id, name), 1)).ok).toBe(true);
        expect(await repos.characters.create(characterInput(account.id), 1)).toEqual({
          ok: false,
          reason: 'limit_reached',
        });
        expect(
          await repos.characters.create(characterInput(other.id, name.toUpperCase()), 1),
        ).toEqual({ ok: false, reason: 'name_taken' });
        expect((await repos.characters.create(characterInput(other.id), 1)).ok).toBe(true);
      });

      it('chooseName changes the name and nothing else, and frees the old one (G1)', async () => {
        const account = await newAccount();
        const created = await repos.characters.create(characterInput(account.id), 1);
        if (!created.ok) throw new Error(created.reason);
        const { character } = created;
        const taken = characterInput((await newAccount()).id);
        expect((await repos.characters.create(taken, 1)).ok).toBe(true);
        const { name, nameKey } = characterInput(account.id);
        const choose = (
          to: { name: string; nameKey: string },
          decision: ChooseNameDecision = 'ok',
          owner = account.id,
        ) =>
          repos.characters.chooseName(owner, character.id, to, (record) => {
            expect(record).toEqual(character);
            return decision;
          });

        for (const reason of ['already_chosen', 'online'] as const) {
          expect(await choose({ name, nameKey }, reason)).toEqual({ ok: false, reason });
        }
        expect(await choose(taken)).toEqual({ ok: false, reason: 'name_taken' });
        const unknown = { ok: false, reason: 'not_found' };
        expect(await choose({ name, nameKey }, 'ok', randomUUID())).toEqual(unknown);
        const list = () => repos.characters.listByAccount(account.id);
        expect(await list()).toEqual([character]);

        // `lastPlayedAt` (`updated_at`) and `version` stay.
        const renamed = { ...character, name };
        expect(await choose({ name, nameKey })).toEqual({ ok: true, character: renamed });
        expect(await list()).toEqual([renamed]);
        const heir = characterInput((await newAccount()).id, character.name);
        expect((await repos.characters.create(heir, 1)).ok).toBe(true);
        const twin = characterInput((await newAccount()).id, name);
        expect(await repos.characters.create(twin, 1)).toEqual({ ok: false, reason: 'name_taken' });
      });

      it('allows only one of several concurrent creations when the limit is 1', async () => {
        const account = await newAccount();
        const results = await Promise.all(
          Array.from({ length: 4 }, () => repos.characters.create(characterInput(account.id), 1)),
        );
        expect(results.filter((r) => r.ok)).toHaveLength(1);
        expect(results.filter((r) => !r.ok && r.reason === 'limit_reached')).toHaveLength(3);
        expect(await repos.characters.listByAccount(account.id)).toHaveLength(1);
      });

      it('M4.9: allows three characters with limit 3, refuses the fourth, lists oldest first', async () => {
        const account = await newAccount();
        const ids: string[] = [];
        for (let i = 0; i < 3; i++) {
          const created = await repos.characters.create(characterInput(account.id), 3);
          if (!created.ok) throw new Error(`create ${i + 1} failed: ${created.reason}`);
          ids.push(created.character.id);
        }
        expect(await repos.characters.create(characterInput(account.id), 3)).toEqual({
          ok: false,
          reason: 'limit_reached',
        });
        expect((await repos.characters.listByAccount(account.id)).map((c) => c.id)).toEqual(ids);
      });

      it('M4.9: lets exactly one of several concurrent creations win at count 2 of 3', async () => {
        const account = await newAccount();
        for (let i = 0; i < 2; i++) {
          expect((await repos.characters.create(characterInput(account.id), 3)).ok).toBe(true);
        }
        const results = await Promise.all(
          Array.from({ length: 4 }, () => repos.characters.create(characterInput(account.id), 3)),
        );
        expect(results.filter((r) => r.ok)).toHaveLength(1);
        expect(results.filter((r) => !r.ok && r.reason === 'limit_reached')).toHaveLength(3);
        expect(await repos.characters.listByAccount(account.id)).toHaveLength(3);
      });

      it('saves state with optimistic versioning', async () => {
        const account = await newAccount();
        const created = await repos.characters.create(characterInput(account.id), 1);
        if (!created.ok) throw new Error('create failed');
        const id = created.character.id;
        const update = {
          characterId: id,
          expectedVersion: 1,
          zoneId: 'zone.test_meadow',
          x: 123.5,
          z: 77.25,
          heading: 1.5,
          hp: 100,
          mp: 30,
          leftWorld: true,
        };
        expect(await repos.characters.saveState(update)).toEqual({ ok: true, version: 2 });
        expect(await repos.characters.findOwned(account.id, id)).toMatchObject({
          x: 123.5,
          z: 77.25,
          heading: 1.5,
          hp: 100,
          mp: 30,
          version: 2,
        });
        expect(await repos.characters.saveState(update)).toEqual({
          ok: false,
          reason: 'version_conflict',
        });
        expect(
          await repos.characters.saveState({ ...update, expectedVersion: 2, leftWorld: false }),
        ).toEqual({ ok: true, version: 3 });
        expect(await repos.characters.saveState({ ...update, characterId: randomUUID() })).toEqual({
          ok: false,
          reason: 'not_found',
        });
        expect(await repos.characters.saveState({ ...update, characterId: 'nope' })).toEqual({
          ok: false,
          reason: 'not_found',
        });
      });

      it('saves level, XP and SP when given and keeps them otherwise (M4)', async () => {
        const account = await newAccount();
        const created = await repos.characters.create(characterInput(account.id), 1);
        if (!created.ok) throw new Error('create failed');
        const id = created.character.id;
        const base = {
          characterId: id,
          zoneId: 'zone.test_meadow',
          x: 10,
          z: 20,
          heading: 0,
          hp: 90,
          mp: 20,
          leftWorld: true,
        };
        expect(
          await repos.characters.saveState({
            ...base,
            expectedVersion: 1,
            level: 4,
            xp: 321,
            sp: 17,
          }),
        ).toEqual({ ok: true, version: 2 });
        expect(await repos.characters.findOwned(account.id, id)).toMatchObject({
          level: 4,
          xp: 321,
          sp: 17,
          hp: 90,
          version: 2,
        });
        // Absent progress fields (callers before M4) leave the columns unchanged.
        expect(await repos.characters.saveState({ ...base, expectedVersion: 2, hp: 80 })).toEqual({
          ok: true,
          version: 3,
        });
        expect(await repos.characters.findOwned(account.id, id)).toMatchObject({
          level: 4,
          xp: 321,
          sp: 17,
          hp: 80,
          version: 3,
        });
        const [listed] = await repos.characters.listByAccount(account.id);
        expect(listed).toMatchObject({ id, level: 4, xp: 321, sp: 17 });
      });

      it('saveState writes the answer with the points it cost and never touches it otherwise (R3)', async () => {
        const account = await newAccount();
        const created = await repos.characters.create(characterInput(account.id), 1);
        if (!created.ok) throw new Error('not created');
        const { id } = created.character;
        expect(created.character).toMatchObject({ answer: null, answerRank: 0 });
        const base = {
          ...{ characterId: id, zoneId: 'zone.test_meadow', x: 1, z: 2, heading: 0, hp: 9, mp: 2 },
          leftWorld: false,
        };
        const read = () => repos.characters.findOwned(account.id, id);
        const first = { answer: 'go', rank: 1 } as const;
        await repos.characters.saveState({ ...base, expectedVersion: 1, sp: 90, answered: first });
        expect(await read()).toMatchObject({ answer: 'go', answerRank: 1, sp: 90 });
        // Together with a completion, in its transaction.
        const questXp = [{ questId: 'quest.nobody', period: '' }];
        const answered = { answer: 'stay', rank: 3 } as const;
        const update = { ...base, sp: 5, questXp, answered };
        await repos.characters.saveState({ ...update, expectedVersion: 2 });
        // The button is learned, but another answer is the matter of a candle: a save cannot bring an old one back.
        expect(await read()).toMatchObject({ answer: 'go', answerRank: 3, sp: 5, version: 3 });
        // Neither a save without it nor one that came too late changes it.
        await repos.characters.saveState({ ...base, expectedVersion: 3, sp: 6 });
        const late = { ...base, expectedVersion: 3, sp: 0, answered: first };
        expect(await repos.characters.saveState(late)).toMatchObject({ ok: false });
        expect(await read()).toMatchObject({ answer: 'go', answerRank: 3, sp: 6, version: 4 });
        // P6 (migration 0025): the last rule is rank 6.
        const last = { ...base, expectedVersion: 4, answered: { answer: 'go', rank: 6 } as const };
        await repos.characters.saveState(last);
        expect(await read()).toMatchObject({ answer: 'go', answerRank: 6, version: 5 });
      });
    });
  });
}

repositoryContract('memory', () => ({
  accounts: createMemoryAccountRepository(),
  sessions: createMemorySessionRepository(),
  characters: createMemoryCharacterRepository(),
}));

describe.skipIf(!url)('PostgreSQL', () => {
  let database: Database;
  beforeAll(async () => {
    database = createDatabase(url ?? '');
    await database.migrate(migrations);
  });
  afterAll(() => database.close());

  repositoryContract('drizzle', () => ({
    accounts: createAccountRepository(database.db),
    sessions: createSessionRepository(database.db),
    characters: createCharacterRepository(database.db),
  }));
});
