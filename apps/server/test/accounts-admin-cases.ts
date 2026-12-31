/**
 * U1 (ADR 0106): contract cases of AccountsAdminRepository, run against the memory implementation (accounts-admin.test.ts) and PostgreSQL
 * (accounts-admin.db.test.ts). `fresh` gives an empty store.
 */
import { randomUUID } from 'node:crypto';
import { ACCOUNTS_LIMITS } from '@ronnage/protocol';
import { beforeEach, describe, expect, it } from 'vitest';
import type {
  AccountsAdminRepository,
  AccountsAdminRules,
  AccountsQuery,
} from '../src/accounts-admin';
import { guestEmail } from '../src/guests/types';
import { PERMANENT_BAN_UNTIL } from '../src/moderation/types';
import type { MemoryAccount, MemoryAccountCharacter } from '../src/persistence';

export const DAY_MS = 24 * 3_600_000;
export const PEOPLE_NOW = new Date(Date.UTC(2026, 11, 31, 12));
/** So many days before now (negative = after). */
export const ago = (days: number) => new Date(PEOPLE_NOW.getTime() - days * DAY_MS);

export const PEOPLE_RULES: AccountsAdminRules = {
  refreshTokenTtlMs: 30 * DAY_MS,
  noviceKeepMs: 3 * DAY_MS,
  places: { bag: 40, chest: 48, shared: 48 },
};

export interface PeopleStores {
  readonly repo: AccountsAdminRepository;
  add(account: MemoryAccount): void | Promise<void>;
}

/** A key as a sign-in `days` ago made it. */
export const key = (days: number, more: Partial<MemoryAccount['sessions'][number]> = {}) => ({
  createdAt: ago(days),
  expiresAt: ago(days - 30),
  revokedAt: null,
  ...more,
});

let counter = 0;
/** Letters only, so it is a name. */
const letters = () =>
  [...String((counter += 1)).padStart(4, '0')].map((d) => 'abcdefghij'[+d]).join('');

export function newCharacter(more: Partial<MemoryAccountCharacter> = {}): MemoryAccountCharacter {
  const createdAt = more.createdAt ?? ago(20);
  return {
    id: randomUUID(),
    name: `Postava${letters()}`,
    classId: 'class.warden',
    level: 1,
    currency: 0,
    createdAt,
    updatedAt: createdAt,
    lastSeenAt: null,
    deletedAt: null,
    items: [],
    chest: null,
    ...more,
  };
}

export function newPerson(more: Partial<MemoryAccount> = {}): MemoryAccount {
  const id = randomUUID();
  const kind = more.kind ?? 'player';
  return {
    id,
    kind,
    email: kind === 'guest' ? guestEmail(id) : `person-${letters()}@ronnage.test`,
    emailVerifiedAt: kind === 'player' ? ago(20) : null,
    role: 'player',
    createdAt: ago(20),
    bannedUntil: null,
    sessions: [],
    mutes: [],
    characters: [],
    shared: null,
    claimEndsAt: null,
    isReported: false,
    ...more,
  };
}

const ALL: AccountsQuery = { kind: 'player', order: 'seen', query: null, offset: 0, limit: 50 };

export function describeAccountsAdmin(title: string, fresh: () => Promise<PeopleStores>): void {
  describe(title, () => {
    let stores: PeopleStores;
    let repo: AccountsAdminRepository;
    beforeEach(async () => {
      stores = await fresh();
      repo = stores.repo;
    });

    async function add(more: Partial<MemoryAccount> = {}) {
      const person = newPerson(more);
      await stores.add(person);
      return person;
    }
    const page = (more: Partial<AccountsQuery> = {}) => repo.list({ ...ALL, ...more }, PEOPLE_NOW);
    const idsOf = async (more: Partial<AccountsQuery> = {}) =>
      (await page(more)).rows.map(({ id }) => id);

    describe('a page', () => {
      it('of nobody is empty', async () => {
        const counts = { players: 0, newInWeek: 0, activeInDay: 0, guests: 0 };
        expect(await page()).toEqual({ total: 0, rows: [], counts });
      });

      it('tells who somebody is, his live characters and the last times', async () => {
        const low = newCharacter({ level: 3, updatedAt: ago(5), lastSeenAt: ago(5) });
        const high = newCharacter({ level: 12, updatedAt: ago(2), lastSeenAt: ago(6) });
        const gone = newCharacter({ level: 20, updatedAt: ago(1), deletedAt: ago(1) });
        const person = await add({
          role: 'gm',
          sessions: [key(9), key(4)],
          characters: [low, high, gone],
        });
        const { rows, total } = await page();
        expect(total).toBe(1);
        expect(rows).toEqual([
          {
            id: person.id,
            kind: 'player',
            email: person.email,
            emailVerified: true,
            role: 'gm',
            createdAt: ago(20),
            lastLoginAt: ago(4),
            lastPlayedAt: ago(2),
            bannedUntil: null,
            mute: null,
            leavesAt: null,
            deletedMatch: null,
            characters: [high, low].map(({ id, name, classId, level }) => ({
              ...{ id, name, classId, level },
            })),
          },
        ]);
      });

      it('knows what is not known: no sign-in, never played', async () => {
        await add({ emailVerifiedAt: null, characters: [newCharacter()] });
        await add();
        for (const row of (await page()).rows) {
          expect(row).toMatchObject({ lastLoginAt: null, lastPlayedAt: null });
        }
      });

      it('a signed out browser proved itself all the same', async () => {
        await add({ sessions: [key(3, { revokedAt: ago(2) })] });
        expect((await page()).rows[0]?.lastLoginAt).toEqual(ago(3));
      });

      it('a deletion is no game: what counts is the last leave', async () => {
        const deleted = { updatedAt: ago(1), deletedAt: ago(1) };
        await add({ characters: [newCharacter({ ...deleted, lastSeenAt: ago(8) })] });
        expect((await page()).rows[0]?.lastPlayedAt).toEqual(ago(8));
      });

      it('tells a ban and a mute only while they last', async () => {
        const banned = await add({ bannedUntil: PERMANENT_BAN_UNTIL });
        const over = await add({
          bannedUntil: ago(1),
          mutes: [
            { expiresAt: ago(1), revokedAt: null },
            { expiresAt: null, revokedAt: ago(1) },
          ],
        });
        const muted = await add({
          bannedUntil: ago(-2),
          mutes: [
            { expiresAt: ago(-1), revokedAt: null },
            { expiresAt: ago(-3), revokedAt: null },
          ],
        });
        const silent = await add({
          mutes: [
            { expiresAt: ago(-1), revokedAt: null },
            { expiresAt: null, revokedAt: null },
          ],
        });
        const found = new Map((await page()).rows.map((row) => [row.id, row]));
        const none = { bannedUntil: null, mute: null };
        expect(found.get(banned.id)).toMatchObject({ ...none, bannedUntil: PERMANENT_BAN_UNTIL });
        expect(found.get(over.id)).toMatchObject(none);
        expect(found.get(muted.id)).toMatchObject({
          bannedUntil: ago(-2),
          mute: { until: ago(-3) },
        });
        expect(found.get(silent.id)).toMatchObject({ ...none, mute: { until: null } });
        expect(await repo.show(muted.id, PEOPLE_NOW)).toMatchObject({ mute: { until: ago(-3) } });
      });

      it('comes in three orders, those who miss something last', async () => {
        const played = newCharacter({ level: 5, updatedAt: ago(1) });
        const player = await add({ createdAt: ago(20), characters: [played], sessions: [key(8)] });
        const reader = await add({ createdAt: ago(10), sessions: [key(2)] });
        const never = await add({ createdAt: ago(1), characters: [newCharacter({ level: 9 })] });
        const older = await add({ createdAt: ago(5) });
        expect(await idsOf()).toEqual([player.id, reader.id, never.id, older.id]);
        expect(await idsOf({ order: 'created' })).toEqual([
          never.id,
          older.id,
          reader.id,
          player.id,
        ]);
        expect(await idsOf({ order: 'level' })).toEqual([never.id, player.id, reader.id, older.id]);
      });

      it('pages follow each other without a gap, and behind the last one there is nobody', async () => {
        for (let i = 0; i < 7; i += 1) await add({ createdAt: ago(3) });
        const all = await idsOf();
        expect(new Set(all).size).toBe(7);
        const parts = await Promise.all(
          [0, 3, 6, 9].map((offset) => page({ offset, limit: 3, order: 'level' })),
        );
        expect(parts.map(({ total }) => total)).toEqual([7, 7, 7, 7]);
        expect(parts.flatMap(({ rows }) => rows.map(({ id }) => id))).toEqual(all);
      });

      it('counts everybody, whatever is searched for', async () => {
        await add({ createdAt: ago(6.9), sessions: [key(0.5)] });
        await add({ createdAt: ago(7.1), characters: [newCharacter({ updatedAt: ago(0.9) })] });
        await add({ createdAt: ago(30), sessions: [key(1.1)] });
        await add({ kind: 'guest', createdAt: ago(0.5), sessions: [key(0.5)] });
        await add({ kind: 'bot', characters: [newCharacter({ updatedAt: ago(0.1) })] });
        const counts = { players: 3, newInWeek: 1, activeInDay: 2, guests: 1 };
        expect((await page()).counts).toEqual(counts);
        expect(await page({ query: 'nobody at all' })).toEqual({ total: 0, rows: [], counts });
        expect(await page({ kind: 'guest' })).toMatchObject({ total: 1, counts });
      });
    });

    describe('a search', () => {
      it('finds a part of an address or of a name, without regard to case', async () => {
        const anna = await add({
          email: 'anna.First@ronnage.test',
          characters: [newCharacter({ name: 'Žofie' })],
        });
        const ben = await add({ email: 'ben@ronnage.test' });
        for (const query of ['FIRST', 'na.fi', 'žof', 'ŽOFIE', 'OFI']) {
          expect(await page({ query }), query).toMatchObject({ total: 1, rows: [{ id: anna.id }] });
        }
        expect((await idsOf({ query: '@ronnage.test' })).sort()).toEqual([anna.id, ben.id].sort());
        expect(await idsOf({ query: 'zofie' })).toEqual([]);
      });

      it('takes every character literally', async () => {
        const percent = await add({ email: 'a%b@ronnage.test' });
        const line = await add({ email: 'a_b@ronnage.test' });
        const slash = await add({ email: 'a\\b@ronnage.test' });
        await add({ email: 'axb@ronnage.test' });
        expect(await idsOf({ query: 'a%b' })).toEqual([percent.id]);
        expect(await idsOf({ query: 'a_b' })).toEqual([line.id]);
        expect(await idsOf({ query: '\\' })).toEqual([slash.id]);
        for (const query of ['%%', "' or 1=1 --", 'a.b'])
          expect(await idsOf({ query })).toEqual([]);
      });

      it('finds the owner of a deleted character, once', async () => {
        const name = 'Navratilec';
        const deleted = { name, deletedAt: ago(1) };
        const owner = await add({
          characters: [newCharacter(deleted), newCharacter(deleted), newCharacter({ name })],
        });
        const found = await page({ query: 'vratil' });
        expect(found).toMatchObject({ total: 1, rows: [{ id: owner.id }] });
        expect(found.rows[0]?.characters).toHaveLength(1);
      });

      it('says which deleted character it was, when nothing else of the account explains the hit', async () => {
        const gone = (name: string, days: number) => newCharacter({ name, deletedAt: ago(days) });
        await add({
          email: 'jana@ronnage.test',
          characters: [
            newCharacter({ name: 'Ardena' }),
            ...[gone('Kvidonek', 9), gone('Kvidoslav', 3), gone('Ardenka', 1)],
          ],
        });
        const matchOf = async (query: string | null) =>
          (await page({ query })).rows[0]?.deletedMatch;
        // The last one deleted, as it was written.
        expect(await matchOf('kvido')).toBe('Kvidoslav');
        expect(await matchOf('DONEK')).toBe('Kvidonek');
        // Everybody, the address and a living character need no word.
        for (const query of [null, 'JANA', 'arden']) expect(await matchOf(query)).toBeNull();
        const guest = { kind: 'guest', characters: [gone('HostTichýRys', 2)] } as const;
        await add(guest);
        const [found] = (await page({ kind: 'guest', query: 'tichý' })).rows;
        expect(found).toMatchObject({ deletedMatch: 'HostTichýRys', characters: [] });
      });

      it('never finds a guest by his placeholder, and never shows it', async () => {
        const guest = await add({
          kind: 'guest',
          characters: [newCharacter({ name: 'HostTichýRys' })],
        });
        for (const query of ['guest', 'invalid', guest.id]) {
          expect(await idsOf({ kind: 'guest', query })).toEqual([]);
          expect(await idsOf({ query })).toEqual([]);
        }
        const found = await page({ kind: 'guest', query: 'tichý' });
        const shown = await repo.show(guest.id, PEOPLE_NOW);
        expect(found.rows).toMatchObject([{ id: guest.id, kind: 'guest', email: null }]);
        expect(shown).toMatchObject({ id: guest.id, kind: 'guest', email: null });
        expect(JSON.stringify([found, shown])).not.toContain('invalid');
      });
    });

    it('a bot is nobody: not in a list, not by its name, not by its id', async () => {
      const character = newCharacter({ name: 'Botník' });
      const bot = await add({ kind: 'bot', email: 'bot@bot.invalid', characters: [character] });
      for (const kind of ['player', 'guest'] as const) {
        for (const query of [null, 'botník', 'bot']) {
          expect(await page({ kind, query })).toMatchObject({ total: 0, rows: [] });
        }
      }
      expect(await repo.show(bot.id, PEOPLE_NOW)).toBeNull();
      for (const place of ['bag', 'chest', 'shared'] as const) {
        const ref = { place, account: bot.id, character: character.id };
        expect(await repo.items(ref)).toBeNull();
      }
    });

    describe('one person', () => {
      it('nobody has an unknown id', async () => {
        await add();
        for (const id of [randomUUID(), 'not an id']) {
          expect(await repo.show(id, PEOPLE_NOW)).toBeNull();
          expect(await repo.items({ place: 'shared', account: id })).toBeNull();
        }
      });

      it('has characters with what they carry, the newest live one first, then the deleted', async () => {
        const thing = (slot: string, itemId = 'item.test_herb', qty = 1) => ({ itemId, qty, slot });
        const first = newCharacter({
          ...{ createdAt: ago(9), updatedAt: ago(3), level: 7, currency: 120 },
          items: [thing('equip:head'), thing('bag:10', 'item.test_ore', 5), thing('bag:2')],
          chest: [thing('chest:0'), thing('chest:7', 'item.test_ore', 999)],
        });
        const second = newCharacter({ createdAt: ago(4) });
        const early = newCharacter({ deletedAt: ago(6), updatedAt: ago(6), currency: 9 });
        const late = newCharacter({ deletedAt: ago(2), updatedAt: ago(2), lastSeenAt: ago(3) });
        const person = await add({
          sessions: [key(1)],
          characters: [first, second, early, late],
          shared: { currency: 5000, items: [thing('chest:3')] },
        });
        const other = await add({
          characters: [newCharacter()],
          shared: { currency: 1, items: [] },
        });
        const shown = await repo.show(person.id, PEOPLE_NOW);
        expect(shown).toMatchObject({
          ...{ id: person.id, kind: 'player', email: person.email, leavesAt: null },
          ...{ lastLoginAt: ago(1), lastPlayedAt: ago(3) },
          shared: { stacks: 1, currency: 5000 },
        });
        expect(shown?.characters.map(({ id }) => id)).toEqual(
          [second, first, late, early].map(({ id }) => id),
        );
        const { id, name, classId } = first;
        expect(shown?.characters[1]).toEqual({
          ...{ id, name, classId, level: 7, currency: 120 },
          ...{ createdAt: ago(9), lastPlayedAt: ago(3), deletedAt: null },
          ...{ bag: 2, worn: 1, chest: 2 },
        });
        expect(shown?.characters[2]).toMatchObject({ deletedAt: ago(2), lastPlayedAt: ago(3) });

        const ref = { account: person.id, character: first.id };
        expect(await repo.items({ ...ref, place: 'bag' })).toEqual({
          ...{ currency: 120, slots: 40 },
          items: [thing('bag:2'), thing('bag:10', 'item.test_ore', 5), thing('equip:head')],
        });
        expect(await repo.items({ ...ref, place: 'chest' })).toEqual({
          ...{ currency: 0, slots: 48 },
          items: [thing('chest:0'), thing('chest:7', 'item.test_ore', 999)],
        });
        expect(await repo.items({ account: person.id, place: 'shared' })).toEqual({
          ...{ currency: 5000, slots: 48 },
          items: [thing('chest:3')],
        });
        // A deleted one keeps his things; a character of somebody else is not his.
        const of = { account: person.id, place: 'bag' } as const;
        expect(await repo.items({ ...of, character: early.id })).toMatchObject({ currency: 9 });
        const [stranger] = other.characters;
        expect(await repo.items({ ...of, character: stranger?.id ?? '' })).toBeNull();
        expect(await repo.items({ ...of, character: 'not an id' })).toBeNull();
      });

      it('a chest nobody opened is empty, not missing', async () => {
        const character = newCharacter();
        const person = await add({ characters: [character] });
        expect(await repo.show(person.id, PEOPLE_NOW)).toMatchObject({
          shared: null,
          characters: [{ chest: 0 }],
        });
        for (const place of ['chest', 'shared'] as const) {
          expect(await repo.items({ place, account: person.id, character: character.id })).toEqual({
            currency: 0,
            slots: 48,
            items: [],
          });
        }
      });

      it('shows at most so many characters, the live ones among them', async () => {
        const deleted = Array.from({ length: ACCOUNTS_LIMITS.maxCharacters + 5 }, (_, i) =>
          newCharacter({ deletedAt: ago(i + 1) }),
        );
        const live = newCharacter({ createdAt: ago(200) });
        const person = await add({ characters: [...deleted, live] });
        const shown = (await repo.show(person.id, PEOPLE_NOW))?.characters ?? [];
        expect(shown).toHaveLength(ACCOUNTS_LIMITS.maxCharacters);
        expect(shown[0]?.id).toBe(live.id);
        expect(shown[1]?.id).toBe(deleted[0]?.id);
      });
    });

    describe('a guest', () => {
      /** Born 10 days ago; his one key was renewed 2 days ago, which moved only its end. */
      const guest = (more: Partial<MemoryAccount> = {}, level = 4) =>
        newPerson({
          kind: 'guest',
          createdAt: ago(10),
          sessions: [key(10, { expiresAt: ago(2 - 30) })],
          characters: [newCharacter({ createdAt: ago(10), updatedAt: ago(2), level })],
          ...more,
        });
      const leaves = async (person: MemoryAccount) => {
        await stores.add(person);
        const [row] = (await page({ kind: 'guest' })).rows.filter(({ id }) => id === person.id);
        const shown = await repo.show(person.id, PEOPLE_NOW);
        expect(shown?.leavesAt).toEqual(row?.leavesAt);
        return row;
      };

      it('last proved himself when his key was renewed, and goes with it', async () => {
        expect(await leaves(guest())).toMatchObject({
          lastLoginAt: ago(2),
          lastPlayedAt: ago(2),
          leavesAt: ago(-28),
        });
      });

      it('on the first level goes sooner, after a sign-out at once, but never on his first day', async () => {
        expect(await leaves(guest({}, 1))).toMatchObject({ leavesAt: ago(-1) });
        const out = [key(10, { expiresAt: ago(-28), revokedAt: ago(1) })];
        expect(await leaves(guest({ sessions: out }))).toMatchObject({ leavesAt: ago(1) });
        const today = [key(0.25, { revokedAt: ago(0.1) })];
        const born = { createdAt: ago(0.25), sessions: today, characters: [] };
        expect(await leaves(guest(born))).toMatchObject({ leavesAt: ago(-0.75) });
      });

      it('a link in his e-mail and an open report hold him', async () => {
        const out = { sessions: [key(10, { revokedAt: ago(3) })] };
        const claim = { ...out, claimEndsAt: ago(-0.5) };
        expect(await leaves(guest(claim))).toMatchObject({ leavesAt: ago(-0.5) });
        const old = { ...out, claimEndsAt: ago(0.5) };
        expect(await leaves(guest(old))).toMatchObject({ leavesAt: ago(3) });
        const report = { ...out, isReported: true };
        expect(await leaves(guest(report))).toMatchObject({ leavesAt: ago(3 - 30) });
      });
    });
  });
}
