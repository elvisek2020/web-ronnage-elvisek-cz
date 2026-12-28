/**
 * G1 (ADR 0098): contract cases of GuestRepository, run against the memory implementation (guests-repository.test.ts) and PostgreSQL
 * (guests-repository.db.test.ts). `fresh` gives an empty store.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { characterNameKey } from '@ronnage/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type {
  AccountRepository,
  EmailVerificationRepository,
  SessionRepository,
} from '../src/auth/types';
import type { CharacterRepository } from '../src/characters/types';
import {
  GUEST_PASSWORD_HASH,
  type GuestClaim,
  guestEmail,
  type GuestRepository,
} from '../src/guests/types';
import { TEST_ZONE } from './fixtures';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** A guest starts here; the cases look at him later. */
export const GUEST_START = new Date(Date.UTC(2026, 11, 1, 12));
export const later = (days: number) => new Date(GUEST_START.getTime() + days * DAY_MS);
export const ruleAt = (days: number) => ({ now: later(days), noviceBefore: later(days - 3) });
const KEY_DAYS = 30;

export interface GuestStores {
  readonly repo: GuestRepository;
  readonly accounts: AccountRepository;
  readonly characters: CharacterRepository;
  readonly sessions: SessionRepository;
  readonly links: EmailVerificationRepository;
  /** What the zone saves: the level, and `at` = when the character was played last. */
  played(characterId: string, level: number, at: Date): Promise<void>;
  /** A player report about the account; `open` = nobody resolved it. */
  report(accountId: string, open: boolean): Promise<void>;
  /** Every stored link of the account. */
  linksOf(accountId: string): Promise<{ used: boolean; claims: string[] }[]>;
}

export const newHash = () => randomBytes(32).toString('hex');
/** Letters only, so it is a name. */
const letters = () =>
  randomBytes(8)
    .toString('hex')
    .replace(/\d/g, (d) => 'ghijklmnop'[+d] ?? 'x');

export function guestInput(name = `Host${letters().slice(0, 10)}`, now = GUEST_START) {
  const tokenHash = newHash();
  return {
    email: guestEmail(randomUUID()),
    character: {
      name,
      nameKey: characterNameKey(name),
      classId: 'class.warden',
      zoneId: TEST_ZONE.id,
      x: 10,
      z: 12,
      hp: 120,
      mp: 40,
      appearance: { hair: 'short' },
    },
    session: {
      tokenHash,
      familyId: randomUUID(),
      expiresAt: new Date(now.getTime() + KEY_DAYS * DAY_MS),
    },
  };
}

/** A new guest and his key. */
export async function newGuest(repo: GuestRepository, now = GUEST_START, name?: string) {
  const input = guestInput(name, now);
  const created = await repo.create(input, now);
  if (!created.ok) throw new Error(created.reason);
  const { account, character } = created;
  return { id: account.id, account, character, input, key: input.session.tokenHash };
}

export const newClaim = (): GuestClaim => ({
  email: `${letters()}@ronnage.test`,
  passwordHash: `argon2-of-${letters()}`,
});

export function describeGuestRepository(title: string, fresh: () => Promise<GuestStores>): void {
  describe(title, () => {
    let stores: GuestStores;
    let repo: GuestRepository;
    beforeEach(async () => {
      stores = await fresh();
      repo = stores.repo;
    });

    /** A link with a claim that works for a day from `at`. */
    async function ask(accountId: string, claim: GuestClaim, at = GUEST_START) {
      const tokenHash = newHash();
      const expiresAt = new Date(at.getTime() + DAY_MS);
      expect(await repo.claim({ accountId, tokenHash, expiresAt }, claim, at)).toBe('ok');
      return tokenHash;
    }

    describe('a new guest', () => {
      it('is an account without address and password, one character and one key', async () => {
        const { id, character, input, key } = await newGuest(repo);
        expect(await stores.accounts.findById(id)).toEqual({
          id,
          email: input.email,
          passwordHash: GUEST_PASSWORD_HASH,
          kind: 'guest',
          bannedUntil: null,
          emailVerifiedAt: null,
          credentialsEpoch: 0,
          createdAt: GUEST_START,
        });
        const { name, classId, appearance } = input.character;
        const expected = { accountId: id, name, classId, appearance, level: 1, lastPlayedAt: null };
        expect(character).toMatchObject(expected);
        expect(await stores.characters.listByAccount(id)).toEqual([character]);
        expect(await stores.sessions.findByHash(key)).toMatchObject({
          accountId: id,
          expiresAt: input.session.expiresAt,
          rotatedAt: null,
          revokedAt: null,
          credentialsEpoch: 0,
        });
      });

      it('leaves nothing behind when somebody has the name', async () => {
        const { character } = await newGuest(repo);
        const second = guestInput(character.name.toUpperCase());
        expect(await repo.create(second, GUEST_START)).toEqual({ ok: false, reason: 'name_taken' });
        expect(await stores.accounts.findByEmail(second.email)).toBeNull();
        expect(await stores.sessions.findByHash(second.session.tokenHash)).toBeNull();
        expect(await repo.countKept()).toBe(1);
      });

      it('takes a name that begins alike out of the free ones', async () => {
        const { character } = await newGuest(repo, GUEST_START, 'HostTichýRys');
        const taken = await repo.takenNames('host');
        expect([...taken]).toEqual([characterNameKey(character.name)]);
        expect((await repo.takenNames('hostr')).size).toBe(0);
      });

      it('counts for 24 hours, also after he signed out, and is kept until he goes', async () => {
        const { input } = await newGuest(repo);
        await stores.sessions.revokeFamily(input.session.familyId, later(0.1));
        await newGuest(repo, later(0.5));
        expect(await repo.countToday(later(0.9))).toBe(2);
        expect(await repo.countToday(later(1.2))).toBe(1);
        expect(await repo.countKept()).toBe(2);
      });

      it('is no newcomer of the funnel before he registers', async () => {
        const { id, character } = await newGuest(repo);
        expect(await stores.characters.firstCharacterIdOfAccount(id)).toBeNull();
        expect(await repo.turn(id, newClaim(), later(1))).toBe('turned');
        expect(await stores.characters.firstCharacterIdOfAccount(id)).toBe(character.id);
      });
    });

    describe('from guest to player', () => {
      it('the link turns the same row, keeps the key and holds no hash any more', async () => {
        const { id, key, character } = await newGuest(repo);
        const claim = newClaim();
        const link = await ask(id, claim);
        expect(await stores.accounts.findById(id)).toMatchObject({ kind: 'guest' });
        expect(await repo.pendingClaim(id, later(0.5))).toBe(claim.email);

        const at = later(0.5);
        const answer = { ok: true, accountId: id, turned: true };
        expect(await stores.links.consume(link, at)).toEqual(answer);
        expect(await stores.accounts.findById(id)).toMatchObject({
          ...claim,
          kind: 'player',
          emailVerifiedAt: at,
          credentialsEpoch: 0,
        });
        expect(await stores.accounts.findByEmail(claim.email)).toMatchObject({ id });
        expect(await stores.characters.listByAccount(id)).toEqual([character]);
        expect(await stores.sessions.findByHash(key)).toMatchObject({ revokedAt: null });
        expect(await stores.linksOf(id)).toEqual([{ used: true, claims: [] }]);
        expect(await repo.pendingClaim(id, at)).toBeNull();
        expect(await repo.countKept()).toBe(0);
        // The second click.
        const used = { ok: false, reason: 'used', accountId: id };
        expect(await stores.links.consume(link, at)).toEqual(used);
      });

      it('a second claim kills the first link', async () => {
        const { id } = await newGuest(repo);
        const first = await ask(id, newClaim());
        const claim = newClaim();
        const second = await ask(id, claim, later(0.1));
        const gone = { ok: false, reason: 'not_found' };
        expect(await stores.links.consume(first, later(0.2))).toEqual(gone);
        expect(await stores.links.consume(second, later(0.2))).toMatchObject({ ok: true });
        expect(await stores.accounts.findById(id)).toMatchObject(claim);
      });

      it('a link that is sent again takes the claim over', async () => {
        const { id } = await newGuest(repo);
        const claim = newClaim();
        const first = await ask(id, claim);
        const again = { accountId: id, tokenHash: newHash(), expiresAt: later(1.5) };
        expect(await repo.reclaim(again, later(0.5))).toEqual({ ok: true, email: claim.email });
        expect(await stores.linksOf(id)).toHaveLength(1);
        expect(await stores.links.consume(first, later(0.6))).toMatchObject({ ok: false });
        // Past the end of the first one.
        expect(await stores.links.consume(again.tokenHash, later(1.2))).toMatchObject({ ok: true });
        expect(await stores.accounts.findById(id)).toMatchObject(claim);
      });

      it('there is nothing to send again without a claim, nor once it ran out', async () => {
        const { id } = await newGuest(repo);
        const link = () => ({ accountId: id, tokenHash: newHash(), expiresAt: later(9) });
        const none = { ok: false, reason: 'no_claim' };
        expect(await repo.reclaim(link(), GUEST_START)).toEqual(none);
        const expired = await ask(id, newClaim());
        expect(await repo.reclaim(link(), later(1))).toEqual(none);
        expect(await repo.pendingClaim(id, later(1))).toBeNull();
        expect(await stores.links.consume(expired, later(1))).toMatchObject({ reason: 'expired' });
        expect(await stores.accounts.findById(id)).toMatchObject({ kind: 'guest' });
      });

      it('of two guests with one address the first click wins and the other stays whole', async () => {
        const one = await newGuest(repo);
        const two = await newGuest(repo);
        const claim = newClaim();
        const links = [await ask(one.id, claim), await ask(two.id, claim)];
        const answers = await Promise.all(
          links.map((link) => stores.links.consume(link, later(0.1))),
        );
        expect(answers.filter(({ ok }) => ok)).toHaveLength(1);
        const loser = answers[0]?.ok ? two : one;
        const taken = { ok: false, reason: 'email_taken', accountId: loser.id };
        expect(answers).toContainEqual(taken);
        expect(await stores.accounts.findById(loser.id)).toEqual(loser.account);
        expect(await stores.characters.listByAccount(loser.id)).toEqual([loser.character]);
        expect(await stores.sessions.findByHash(loser.key)).toMatchObject({ revokedAt: null });
        // The link was not used up, and he may ask for another address.
        expect(await stores.linksOf(loser.id)).toMatchObject([{ used: false }]);
        const other = await ask(loser.id, newClaim(), later(0.2));
        expect(await stores.links.consume(other, later(0.3))).toMatchObject({ turned: true });
      });

      it('two clicks at once turn him once', async () => {
        const { id } = await newGuest(repo);
        const link = await ask(id, newClaim());
        const answers = await Promise.all([1, 2].map(() => stores.links.consume(link, later(0.1))));
        expect(answers.map((answer) => (answer.ok ? 'ok' : answer.reason)).sort()).toEqual([
          'ok',
          'used',
        ]);
      });

      it('without a link, for development, and never twice', async () => {
        const { id } = await newGuest(repo);
        await ask(id, newClaim());
        const claim = newClaim();
        expect(await repo.turn(id, claim, later(1))).toBe('turned');
        expect(await stores.accounts.findById(id)).toMatchObject({ ...claim, kind: 'player' });
        expect(await stores.linksOf(id)).toEqual([]);
        expect(await repo.turn(id, newClaim(), later(1))).toBe('not_a_guest');
        const link = { accountId: id, tokenHash: newHash(), expiresAt: later(2) };
        expect(await repo.claim(link, newClaim(), later(1))).toBe('not_a_guest');
        const refused = { ok: false, reason: 'not_a_guest' };
        expect(await repo.reclaim(link, later(1))).toEqual(refused);
        expect(await repo.turn(randomUUID(), newClaim(), later(1))).toBe('not_a_guest');

        const other = await newGuest(repo);
        expect(await repo.turn(other.id, claim, later(1))).toBe('email_taken');
        expect(await stores.accounts.findById(other.id)).toEqual(other.account);
      });

      it('a link without a claim says nothing about a guest', async () => {
        // Only a server from before G1 can have sent one, to the placeholder.
        const { id, account } = await newGuest(repo);
        const tokenHash = newHash();
        await stores.links.issue({ accountId: id, tokenHash, expiresAt: later(1) }, GUEST_START);
        const refused = { ok: false, reason: 'not_found' };
        expect(await stores.links.consume(tokenHash, later(0.1))).toEqual(refused);
        expect(await stores.accounts.findById(id)).toEqual(account);
      });

      it('the link of a player works as ever', async () => {
        const created = await stores.accounts.create(newClaim());
        if (!created.ok) throw new Error(created.reason);
        const { id: accountId } = created.account;
        const tokenHash = newHash();
        await stores.links.issue({ accountId, tokenHash, expiresAt: later(1) }, GUEST_START);
        const answer = await stores.links.consume(tokenHash, later(0.5));
        expect(answer).toEqual({ ok: true, accountId });
        const verified = { kind: 'player', emailVerifiedAt: later(0.5) };
        expect(await stores.accounts.findById(accountId)).toMatchObject(verified);
      });
    });

    describe('who may go', () => {
      const idsAt = async (days: number, limit = 100) =>
        (await repo.removable(ruleAt(days), limit)).map(({ accountId }) => accountId);

      /** A guest of level 5, played at the start. */
      async function hero(now = GUEST_START) {
        const guest = await newGuest(repo, now);
        await stores.played(guest.character.id, 5, now);
        return guest;
      }

      it('with a key that ran out, oldest first, no more than asked for', async () => {
        const second = await hero(later(0.5));
        const first = await hero();
        expect(await idsAt(29.9)).toEqual([]);
        expect(await repo.removable(ruleAt(30.1), 100)).toEqual([
          { accountId: first.id, characterId: first.character.id },
        ]);
        expect(await idsAt(31)).toEqual([first.id, second.id]);
        expect(await idsAt(31, 1)).toEqual([first.id]);
        // Every renewal moves the end.
        await stores.sessions.extend(first.key, later(50), later(20));
        expect(await idsAt(31)).toEqual([second.id]);
      });

      it('signed out or banned, but nobody in his first 24 hours', async () => {
        const { id, input } = await hero();
        await stores.sessions.revokeFamily(input.session.familyId, later(0.1));
        expect(await idsAt(0.9)).toEqual([]);
        expect(await repo.remove(id, ruleAt(0.9))).toBe(false);
        expect(await idsAt(1.1)).toEqual([id]);
      });

      it('at the first level three days after he played, or after he came and never entered', async () => {
        const idle = await newGuest(repo);
        const played = await newGuest(repo);
        await stores.played(played.character.id, 1, later(2));
        const grown = await hero();
        expect(await idsAt(2.9)).toEqual([]);
        expect(await idsAt(3.1)).toEqual([idle.id]);
        expect((await idsAt(5.1)).sort()).toEqual([idle.id, played.id].sort());
        expect(await repo.remove(grown.id, ruleAt(5.1))).toBe(false);
      });

      it('not while a link waits for its click', async () => {
        const { id } = await newGuest(repo);
        await ask(id, newClaim(), later(9.5));
        expect(await idsAt(10)).toEqual([]);
        expect(await repo.remove(id, ruleAt(10))).toBe(false);
        expect(await idsAt(10.6)).toEqual([id]);
      });

      it('an unresolved report holds him, thirty days after his key died at most', async () => {
        const reported = await hero();
        const novice = await newGuest(repo);
        const resolved = await hero();
        await stores.report(reported.id, true);
        await stores.report(novice.id, true);
        await stores.report(resolved.id, false);
        await stores.sessions.revokeFamily(reported.input.session.familyId, later(2));
        expect(await idsAt(31)).toEqual([resolved.id]);
        expect(await repo.remove(reported.id, ruleAt(31.9))).toBe(false);
        expect(await idsAt(32.1)).toContain(reported.id);
        // The key of the novice ran out by itself on day 30.
        expect(await idsAt(59.9)).not.toContain(novice.id);
        expect(await idsAt(60.1)).toContain(novice.id);
      });

      it('the cleaning of old sessions leaves his key, from whose end the thirty days are counted', async () => {
        const reported = await newGuest(repo);
        const player = await newGuest(repo);
        expect(await repo.turn(player.id, newClaim(), later(0.5))).toBe('turned');
        await stores.report(reported.id, true);
        // Both keys ran out on day 30.
        expect(await stores.sessions.deleteStale(later(29))).toBe(0);
        expect(await stores.sessions.deleteStale(later(40))).toBeGreaterThan(0);
        expect(await stores.sessions.findByHash(player.key)).toBeNull();
        expect(await stores.sessions.findByHash(reported.key)).not.toBeNull();
        expect(await idsAt(59.9)).not.toContain(reported.id);
        expect(await idsAt(60.1)).toContain(reported.id);
      });

      it('goes with everything he had, and never a player', async () => {
        const { id, key, character, input } = await newGuest(repo);
        const player = await newGuest(repo);
        expect(await repo.turn(player.id, newClaim(), later(0.5))).toBe('turned');
        for (const each of [input, player.input]) {
          await stores.sessions.revokeFamily(each.session.familyId, later(0.6));
        }
        await ask(id, newClaim());
        expect(await idsAt(90)).toEqual([id]);
        expect(await repo.remove(player.id, ruleAt(90))).toBe(false);
        expect(await repo.remove(id, ruleAt(90))).toBe(true);
        expect(await repo.remove(id, ruleAt(90))).toBe(false);

        expect(await stores.accounts.findById(id)).toBeNull();
        expect(await stores.characters.findOwned(id, character.id)).toBeNull();
        expect(await stores.sessions.findByHash(key)).toBeNull();
        expect(await stores.linksOf(id)).toEqual([]);
        expect(await stores.accounts.findById(player.id)).toMatchObject({ kind: 'player' });
        expect(await stores.characters.listByAccount(player.id)).toHaveLength(1);
        // His name is free again.
        expect((await repo.create(guestInput(character.name), later(90))).ok).toBe(true);
      });

      it('turned and removed at once: one of them happens, whichever comes first', async () => {
        for (let round = 0; round < 4; round++) {
          const { id, input } = await hero();
          await stores.sessions.revokeFamily(input.session.familyId, later(0.1));
          const turn = () => repo.turn(id, newClaim(), later(5));
          const remove = () => repo.remove(id, ruleAt(5));
          const calls = round % 2 === 0 ? [turn(), remove()] : [remove(), turn()];
          const answers = await Promise.all(calls);
          const isTurned = answers.includes('turned');
          expect(answers.includes(true)).toBe(!isTurned);
          const left = await stores.accounts.findById(id);
          expect(left?.kind).toBe(isTurned ? 'player' : undefined);
        }
      });
    });

    it('forgets what a dead link carried, and no other one', async () => {
      const one = await newGuest(repo);
      const two = await newGuest(repo);
      await ask(one.id, newClaim());
      await ask(two.id, newClaim(), later(1));
      expect(await repo.forgetClaims(later(1))).toBe(0);
      expect(await repo.forgetClaims(later(1.5))).toBe(1);
      expect(await stores.linksOf(one.id)).toEqual([]);
      expect(await stores.linksOf(two.id)).toHaveLength(1);
    });
  });
}
