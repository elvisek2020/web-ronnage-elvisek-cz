/**
 * U1 (ADR 0106): in-memory AccountsAdminRepository with the semantics of the Drizzle one (tests). It holds what tests `add`, one object per
 * account with everything the tables would have about it.
 */
import { type AccountPlace, ACCOUNTS_LIMITS, type AccountRole } from '@ronnage/protocol';
import { characterNameKey, compareSlotKeys } from '@ronnage/shared';
import { deletedMatchOf } from '../accounts-admin/match';
import { leavesAtOf, loginAtOf, playedAtOf } from '../accounts-admin/times';
import type {
  AccountCharacterRecord,
  AccountPerson,
  AccountsAdminRepository,
  AccountsAdminRules,
} from '../accounts-admin/types';
import type { AccountKind } from '../auth/types';

export interface MemoryAccountThing {
  readonly itemId: string;
  readonly qty: number;
  readonly slot: string;
}

export interface MemoryAccountCharacter {
  readonly id: string;
  readonly name: string;
  readonly classId: string;
  readonly level: number;
  readonly currency: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly lastSeenAt: Date | null;
  readonly deletedAt: Date | null;
  /** The bag and what is worn. */
  readonly items: readonly MemoryAccountThing[];
  /** null = never opened. */
  readonly chest: readonly MemoryAccountThing[] | null;
}

export interface MemoryAccount {
  readonly id: string;
  readonly kind: AccountKind;
  readonly email: string;
  readonly emailVerifiedAt: Date | null;
  readonly role: AccountRole;
  readonly createdAt: Date;
  readonly bannedUntil: Date | null;
  readonly sessions: readonly {
    readonly createdAt: Date;
    readonly expiresAt: Date;
    readonly revokedAt: Date | null;
  }[];
  /** `expires_at` and `revoked_at` of every mute. */
  readonly mutes: readonly { readonly expiresAt: Date | null; readonly revokedAt: Date | null }[];
  readonly characters: readonly MemoryAccountCharacter[];
  readonly shared: {
    readonly currency: number;
    readonly items: readonly MemoryAccountThing[];
  } | null;
  /** End of the unused link of a guest, null = he has none. */
  readonly claimEndsAt: Date | null;
  readonly isReported: boolean;
}

export interface MemoryAccountsAdminRepository extends AccountsAdminRepository {
  /** Test helper: a new account, or a new state of it. */
  add(account: MemoryAccount): void;
  /** Test helper: runs before every read; may wait, or reject like a lost database. */
  before: () => Promise<void>;
}

const DAY_MS = 24 * 3600 * 1000;

const latest = (dates: readonly (Date | null)[]): Date | null =>
  dates.reduce((best, date) => (date && (!best || date > best) ? date : best), null);

/** Newest first, null last. */
const newer = (a: Date | null, b: Date | null) =>
  (b?.getTime() ?? -Infinity) === (a?.getTime() ?? -Infinity)
    ? 0
    : (b?.getTime() ?? -Infinity) - (a?.getTime() ?? -Infinity);

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);

export function createMemoryAccountsAdminRepository(
  rules: AccountsAdminRules,
): MemoryAccountsAdminRepository {
  const accounts = new Map<string, MemoryAccount>();
  const find = (id: string) => {
    const found = accounts.get(id);
    return found && found.kind !== 'bot' ? found : null;
  };
  const living = ({ characters }: MemoryAccount) =>
    characters.filter(({ deletedAt }) => deletedAt === null);
  const topLevel = (account: MemoryAccount) =>
    Math.max(0, ...living(account).map(({ level }) => level));
  const loginOf = ({ sessions }: MemoryAccount, now: Date) =>
    latest(sessions.map((one) => loginAtOf(one, rules.refreshTokenTtlMs, now)));
  const playedOf = ({ characters }: MemoryAccount) => latest(characters.map(playedAtOf));
  const seenOf = (account: MemoryAccount, now: Date) =>
    latest([loginOf(account, now), playedOf(account)]);

  const personOf = (account: MemoryAccount, now: Date): AccountPerson => {
    const { id, kind, email, emailVerifiedAt, role, createdAt, bannedUntil } = account;
    const mutes = account.mutes.filter(
      ({ expiresAt, revokedAt }) => revokedAt === null && (expiresAt === null || expiresAt > now),
    );
    const isGuest = kind === 'guest';
    return {
      id,
      kind: isGuest ? 'guest' : 'player',
      email: isGuest ? null : email,
      emailVerified: emailVerifiedAt !== null,
      role,
      createdAt,
      lastLoginAt: loginOf(account, now),
      lastPlayedAt: playedOf(account),
      bannedUntil: bannedUntil && bannedUntil > now ? bannedUntil : null,
      mute:
        mutes.length === 0
          ? null
          : {
              until: mutes.some(({ expiresAt }) => expiresAt === null)
                ? null
                : latest(mutes.map(({ expiresAt }) => expiresAt)),
            },
      leavesAt:
        isGuest && rules.noviceKeepMs !== null
          ? leavesAtOf(
              {
                createdAt,
                keyEndsAt: latest(
                  account.sessions.map(({ expiresAt, revokedAt }) =>
                    revokedAt && revokedAt < expiresAt ? revokedAt : expiresAt,
                  ),
                ),
                savedAt: latest(living(account).map(({ updatedAt }) => updatedAt)),
                level: topLevel(account),
                claimEndsAt:
                  account.claimEndsAt && account.claimEndsAt > now ? account.claimEndsAt : null,
                isReported: account.isReported,
              },
              rules.noviceKeepMs,
            )
          : null,
    };
  };
  const stacksOf = (items: readonly MemoryAccountThing[] | null, prefix: string) =>
    items?.filter(({ slot }) => slot.startsWith(prefix)).length ?? 0;
  const held = (place: AccountPlace, currency: number, items: readonly MemoryAccountThing[]) => ({
    currency,
    slots: rules.places[place],
    items: items.map((item) => ({ ...item })).sort((a, b) => compareSlotKeys(a.slot, b.slot)),
  });

  const repository: MemoryAccountsAdminRepository = {
    before: () => Promise.resolve(),
    add: (account) => void accounts.set(account.id, account),

    async list({ kind, order, query, offset, limit }, now) {
      await repository.before();
      const nameKey = query === null ? '' : characterNameKey(query);
      const address = query?.toLowerCase() ?? '';
      const everybody = [...accounts.values()].filter((account) => account.kind !== 'bot');
      const players = everybody.filter((account) => account.kind === 'player');
      const found = everybody.filter(
        (account) =>
          account.kind === kind &&
          (query === null ||
            (kind === 'player' && account.email.toLowerCase().includes(address)) ||
            account.characters.some(({ name }) => characterNameKey(name).includes(nameKey))),
      );
      found.sort(
        (a, b) =>
          (order === 'level' ? topLevel(b) - topLevel(a) : 0) ||
          (order === 'created' ? 0 : newer(seenOf(a, now), seenOf(b, now))) ||
          newer(a.createdAt, b.createdAt) ||
          byId(a, b),
      );
      const isSince = (date: Date | null, days: number) =>
        date !== null && date.getTime() > now.getTime() - days * DAY_MS;
      return {
        total: found.length,
        counts: {
          players: players.length,
          newInWeek: players.filter(({ createdAt }) => isSince(createdAt, 7)).length,
          activeInDay: players.filter((account) => isSince(seenOf(account, now), 1)).length,
          guests: everybody.length - players.length,
        },
        rows: found.slice(offset, offset + limit).map((account) => ({
          ...personOf(account, now),
          deletedMatch: deletedMatchOf(query, {
            email: kind === 'player' ? account.email : null,
            live: living(account).map(({ name }) => name),
            deleted: account.characters
              .filter(({ deletedAt }) => deletedAt !== null)
              .sort((a, b) => newer(a.deletedAt, b.deletedAt) || byId(a, b))
              .map(({ name }) => name),
          }),
          characters: living(account)
            .sort((a, b) => b.level - a.level || newer(b.createdAt, a.createdAt) || byId(a, b))
            .map(({ id, name, classId, level }) => ({ id, name, classId, level })),
        })),
      };
    },

    async show(accountId, now) {
      await repository.before();
      const account = find(accountId);
      if (!account) return null;
      const characters = [...account.characters]
        .sort(
          (a, b) =>
            Number(a.deletedAt !== null) - Number(b.deletedAt !== null) ||
            newer(a.deletedAt, b.deletedAt) ||
            newer(a.createdAt, b.createdAt) ||
            byId(a, b),
        )
        .slice(0, ACCOUNTS_LIMITS.maxCharacters)
        .map((one): AccountCharacterRecord => {
          const { id, name, classId, level, currency, createdAt, deletedAt } = one;
          return {
            ...{ id, name, classId, level, currency, createdAt, deletedAt },
            lastPlayedAt: playedAtOf(one),
            bag: stacksOf(one.items, 'bag:'),
            worn: stacksOf(one.items, 'equip:'),
            chest: stacksOf(one.chest, 'chest:'),
          };
        });
      const { shared } = account;
      return {
        ...personOf(account, now),
        characters,
        shared: shared && { stacks: shared.items.length, currency: shared.currency },
      };
    },

    async items(ref) {
      await repository.before();
      const account = find(ref.account);
      if (!account) return null;
      if (ref.place === 'shared') {
        return held('shared', account.shared?.currency ?? 0, account.shared?.items ?? []);
      }
      const character = account.characters.find(({ id }) => id === ref.character);
      if (!character) return null;
      return ref.place === 'bag'
        ? held('bag', character.currency, character.items)
        : held('chest', 0, character.chest ?? []);
    },
  };
  return repository;
}
