/**
 * G1 (ADR 0098): in-memory GuestRepository with the semantics of the Drizzle one (tests). It keeps no rows of its own: everything lives in the
 * memory repositories of players, and every method changes them synchronously, which makes it as atomic as a transaction.
 */
import { GUEST_LIMITS, type GuestRemovalRule, type GuestRepository } from '../guests/types';
import type {
  MemoryAccountRepository,
  MemoryCharacterRepository,
  MemoryEmailVerificationRepository,
  MemorySessionRepository,
} from './memory';

export interface MemoryGuestDeps {
  readonly accounts: MemoryAccountRepository;
  readonly characters: MemoryCharacterRepository;
  readonly sessions: MemorySessionRepository;
  readonly emailVerifications: MemoryEmailVerificationRepository;
  /** Whether an unresolved player report is about the account; absent = never. */
  readonly hasOpenReport?: (accountId: string) => boolean;
}

export interface MemoryGuestRepository extends GuestRepository {
  /** Test switch: every call fails like a lost database. */
  failing: boolean;
}

export function createMemoryGuestRepository(deps: MemoryGuestDeps): MemoryGuestRepository {
  const { accounts, characters, sessions, emailVerifications } = deps;
  const isGuest = (accountId: string) => accounts.peek(accountId)?.kind === 'guest';

  const answer = async <T>(body: () => T | Promise<T>): Promise<T> => {
    await Promise.resolve();
    if (repository.failing) throw new Error('database unavailable');
    return body();
  };

  const mayGo = async (accountId: string, { now, noviceBefore }: GuestRemovalRule) => {
    const [character] = await characters.listByAccount(accountId);
    // Synchronous from here.
    const account = accounts.peek(accountId);
    if (account?.kind !== 'guest') return false;
    const nowMs = now.getTime();
    if (account.createdAt.getTime() > nowMs - GUEST_LIMITS.dayMs) return false;
    if (emailVerifications.livingClaim(accountId, now)) return false;
    const keys = sessions.all().filter((row) => row.accountId === accountId);
    const isAlive = keys.some(
      (row) => row.revokedAt === null && row.rotatedAt === null && row.expiresAt > now,
    );
    const seen = character?.lastPlayedAt ?? character?.createdAt ?? account.createdAt;
    const isNovice =
      account.createdAt < noviceBefore && (character?.level ?? 1) <= 1 && seen < noviceBefore;
    if (isAlive && !isNovice) return false;
    if (!deps.hasOpenReport?.(accountId)) return true;
    const died = keys.map(({ expiresAt, revokedAt }) =>
      Math.min(expiresAt.getTime(), revokedAt?.getTime() ?? Infinity),
    );
    const diedAt = died.length > 0 ? Math.max(...died) : account.createdAt.getTime();
    return diedAt <= nowMs - GUEST_LIMITS.reportHoldMs;
  };

  const repository: MemoryGuestRepository = {
    failing: false,
    create: ({ email, character, session }, now) =>
      answer(async () => {
        const account = accounts.insertGuest(email, now);
        const created = characters.insert({ ...character, accountId: account.id }, now);
        if (!created) {
          accounts.remove(account.id);
          return { ok: false, reason: 'name_taken' } as const;
        }
        await sessions.insert({ ...session, accountId: account.id, credentialsEpoch: 0 });
        return { ok: true, account, character: created } as const;
      }),
    takenNames: (prefixKey) =>
      answer(() => new Set(characters.liveNameKeys().filter((key) => key.startsWith(prefixKey)))),
    claim: (link, claim, now) =>
      answer(() => {
        if (!isGuest(link.accountId)) return 'not_a_guest';
        emailVerifications.issueClaim(link, claim, now);
        return 'ok';
      }),
    reclaim: (link, now) =>
      answer(() => {
        if (!isGuest(link.accountId)) return { ok: false, reason: 'not_a_guest' } as const;
        const claim = emailVerifications.livingClaim(link.accountId, now);
        if (!claim) return { ok: false, reason: 'no_claim' } as const;
        emailVerifications.issueClaim(link, claim, now);
        return { ok: true, email: claim.email } as const;
      }),
    pendingClaim: (accountId, now) =>
      answer(() => emailVerifications.livingClaim(accountId, now)?.email ?? null),
    turn: (accountId, claim, now) =>
      answer(() => {
        const result = accounts.turnGuest(accountId, claim, now);
        if (result === 'turned') emailVerifications.deleteUnusedForAccount(accountId);
        return result;
      }),
    countKept: () => answer(() => accounts.guests().length),
    countToday: (now) =>
      answer(() => {
        const since = now.getTime() - GUEST_LIMITS.dayMs;
        return accounts.guests().filter(({ createdAt }) => createdAt.getTime() > since).length;
      }),
    removable: (rule, limit) =>
      answer(async () => {
        const found: { accountId: string; characterId: string | null }[] = [];
        for (const { id } of accounts.guests()) {
          if (found.length >= limit) break;
          if (!(await mayGo(id, rule))) continue;
          const [character] = await characters.listByAccount(id);
          found.push({ accountId: id, characterId: character?.id ?? null });
        }
        return found;
      }),
    remove: (accountId, rule) =>
      answer(async () => {
        if (!(await mayGo(accountId, rule))) return false;
        for (const store of [characters, sessions, emailVerifications]) {
          store.removeAllOf(accountId);
        }
        accounts.remove(accountId);
        return true;
      }),
    forgetClaims: (olderThan) => answer(() => emailVerifications.forgetClaims(olderThan)),
  };
  return repository;
}
