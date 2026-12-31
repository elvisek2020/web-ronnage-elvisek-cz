/**
 * U1 (ADR 0106): Drizzle implementation of AccountsAdminRepository. What every method means stands on the interface (accounts-admin/types.ts).
 *
 * A page is four statements (one more of guests, one more of a search), whatever its size, in ONE read-only snapshot on one connection. PostgreSQL itself ends a statement
 * after `STATEMENT_TIMEOUT_MS`, before the pool stops waiting for it (`QUERY_TIMEOUT_MS`), so nothing goes on running behind the game.
 *
 * Whoever logs an error from here uses `loggableError`: the parameters of the failed statement hold the search text.
 */
import { ACCOUNTS_LIMITS } from '@ronnage/protocol';
import { characterNameKey, compareSlotKeys } from '@ronnage/shared';
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { deletedMatchOf } from '../accounts-admin/match';
import { leavesAtOf, playedAtOf } from '../accounts-admin/times';
import type {
  AccountPerson,
  AccountsAdminRepository,
  AccountsAdminRules,
  AccountsQuery,
} from '../accounts-admin/types';
import type { ActiveMute } from '../moderation/types';
import type { Db } from './db';
import { activeSanction, futureBan, latestMute, toDate } from './moderation';
import { isUuid } from './pg-errors';
import {
  account,
  accountSanction,
  character,
  emailVerificationToken,
  itemChest,
  itemInstance,
  playerReport,
  session,
} from './schema';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const STATEMENT_TIMEOUT_MS = 3_000;
const DAY_MS = 24 * 3600 * 1000;

const at = (date: Date) => sql`${date.toISOString()}::timestamptz`;

/**
 * A subquery as a column. Drizzle leaves the table names out of the columns of a select over one table, but not of SQL inside SQL, and here they
 * tell the inner table from the outer one.
 */
const inner = <T>(query: SQL) => sql<T>`(${query})`;

/** Only these two are people. */
const isPerson = inArray(account.kind, ['player', 'guest']);

const personColumns = {
  id: account.id,
  kind: account.kind,
  email: account.email,
  emailVerifiedAt: account.emailVerifiedAt,
  role: account.role,
  createdAt: account.createdAt,
  bannedUntil: account.bannedUntil,
};

type PersonRow = Omit<AccountPerson, 'kind' | 'email' | 'emailVerified' | 'mute' | 'leavesAt'> & {
  readonly kind: string;
  readonly email: string;
  readonly emailVerifiedAt: Date | null;
};

/** Per account: the last proof of a browser (`loginAtOf` in SQL). */
function loginsOf(tx: Tx, rules: AccountsAdminRules, now: Date, only?: SQL) {
  const proved = sql`least(${session.expiresAt} - ${rules.refreshTokenTtlMs} * interval '1 millisecond', ${at(now)})`;
  return tx
    .select({
      accountId: session.accountId,
      at: sql<unknown>`max(greatest(${session.createdAt}, ${proved}))`.as('login_at'),
    })
    .from(session)
    .where(only)
    .groupBy(session.accountId)
    .as('logins');
}

/** Per account: the last save (`playedAtOf` in SQL) and the highest level of a live character. */
function playsOf(tx: Tx, only?: SQL) {
  const saved = sql`case
    when ${character.deletedAt} is not null then ${character.lastSeenAt}
    when ${character.updatedAt} > ${character.createdAt} then ${character.updatedAt}
  end`;
  return tx
    .select({
      accountId: character.accountId,
      at: sql<unknown>`max(${saved})`.as('played_at'),
      level: sql<
        number | null
      >`max(${character.level}) filter (where ${character.deletedAt} is null)`.as('top_level'),
    })
    .from(character)
    .where(only)
    .groupBy(character.accountId)
    .as('plays');
}

const isNamed = (query: string) =>
  sql`strpos(${character.nameKey}, ${characterNameKey(query)}) > 0`;

/** `strpos` knows no wildcards: a `%`, a `_` or a backslash of the search text is only a character. */
function matches(tx: Tx, { kind, query }: AccountsQuery): SQL | undefined {
  const ofKind = eq(account.kind, kind);
  if (query === null) return ofKind;
  const named = tx
    .select({ one: sql`1` })
    .from(character)
    .where(and(eq(character.accountId, account.id), isNamed(query)));
  // The address of a guest is a placeholder nobody may see, so nobody may find him by it either.
  const addressed =
    kind === 'player'
      ? sql`strpos(lower(${account.email}), ${query.toLowerCase()}) > 0`
      : undefined;
  return and(ofKind, or(addressed, exists(named)));
}

async function mutesOf(tx: Tx, ids: readonly string[], now: Date) {
  const rows = await tx
    .select({ accountId: accountSanction.accountId, expiresAt: accountSanction.expiresAt })
    .from(accountSanction)
    .where(and(inArray(accountSanction.accountId, [...ids]), activeSanction('mute', now)));
  const ends = new Map<string, (Date | null)[]>();
  for (const { accountId, expiresAt } of rows) {
    ends.set(accountId, [...(ends.get(accountId) ?? []), expiresAt]);
  }
  return new Map(
    [...ends].map(([id, dates]): [string, ActiveMute | null] => [id, latestMute(dates)]),
  );
}

/** `leavesAtOf` for every guest among `ids`. */
async function leavesOf(tx: Tx, ids: readonly string[], noviceKeepMs: number | null, now: Date) {
  if (noviceKeepMs === null) return new Map<string, Date>();
  const living = sql`${character} where ${character.accountId} = ${account.id} and ${character.deletedAt} is null`;
  const claims = and(
    eq(emailVerificationToken.accountId, account.id),
    isNotNull(emailVerificationToken.claimEmail),
    isNull(emailVerificationToken.usedAt),
    gt(emailVerificationToken.expiresAt, now),
  );
  const reports = tx
    .select({ one: sql`1` })
    .from(playerReport)
    .where(and(eq(playerReport.targetAccountId, account.id), eq(playerReport.status, 'new')));
  const rows = await tx
    .select({
      id: account.id,
      createdAt: account.createdAt,
      // `least` skips a null.
      keyEndsAt: inner<unknown>(
        sql`select max(least(${session.expiresAt}, ${session.revokedAt})) from ${session} where ${session.accountId} = ${account.id}`,
      ),
      savedAt: inner<unknown>(sql`select max(${character.updatedAt}) from ${living}`),
      level: inner<number | null>(sql`select max(${character.level}) from ${living}`),
      claimEndsAt: inner<unknown>(
        sql`select max(${emailVerificationToken.expiresAt}) from ${emailVerificationToken} where ${claims}`,
      ),
      isReported: sql<boolean>`${exists(reports)}`,
    })
    .from(account)
    .where(and(eq(account.kind, 'guest'), inArray(account.id, [...ids])));
  return new Map(
    rows.map((row) => [
      row.id,
      leavesAtOf(
        {
          createdAt: row.createdAt,
          keyEndsAt: toDate(row.keyEndsAt),
          savedAt: toDate(row.savedAt),
          level: row.level ?? 1,
          claimEndsAt: toDate(row.claimEndsAt),
          isReported: row.isReported,
        },
        noviceKeepMs,
      ),
    ]),
  );
}

const personOf = (
  { emailVerifiedAt, email, kind, bannedUntil, ...row }: PersonRow,
  mute: ActiveMute | null,
  leavesAt: Date | null,
  now: Date,
): AccountPerson => ({
  ...row,
  kind: kind === 'guest' ? 'guest' : 'player',
  email: kind === 'player' ? email : null,
  emailVerified: emailVerifiedAt !== null,
  bannedUntil: futureBan(bannedUntil, now),
  mute,
  leavesAt,
});

export function createAccountsAdminRepository(
  db: Db,
  rules: AccountsAdminRules,
): AccountsAdminRepository {
  const read = <T>(work: (tx: Tx) => Promise<T>): Promise<T> =>
    db.transaction(
      async (tx) => {
        await tx.execute(sql.raw(`set local statement_timeout = ${STATEMENT_TIMEOUT_MS}`));
        return work(tx);
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );

  return {
    list: (query, now) =>
      read(async (tx) => {
        const logins = loginsOf(tx, rules, now);
        const plays = playsOf(tx);
        const seen = sql`greatest(${logins.at}, ${plays.at})`;
        const isPlayer = sql`${account.kind} = 'player'`;
        const since = (days: number) => at(new Date(now.getTime() - days * DAY_MS));
        const [numbers] = await tx
          .select({
            total: sql<number>`(count(*) filter (where ${matches(tx, query)}))::int`,
            players: sql<number>`(count(*) filter (where ${isPlayer}))::int`,
            newInWeek: sql<number>`(count(*) filter (where ${isPlayer} and ${account.createdAt} > ${since(7)}))::int`,
            activeInDay: sql<number>`(count(*) filter (where ${isPlayer} and ${seen} > ${since(1)}))::int`,
            guests: sql<number>`(count(*) filter (where not ${isPlayer}))::int`,
          })
          .from(account)
          .leftJoin(logins, eq(logins.accountId, account.id))
          .leftJoin(plays, eq(plays.accountId, account.id))
          .where(isPerson);
        if (!numbers) throw new Error('an aggregate returned no row');
        const { total, ...counts } = numbers;

        const bySeen = sql`${seen} desc nulls last`;
        const first = {
          seen: [bySeen],
          created: [],
          level: [sql`${plays.level} desc nulls last`, bySeen],
        }[query.order];
        const people = await tx
          .select({ ...personColumns, lastLoginAt: logins.at, lastPlayedAt: plays.at })
          .from(account)
          .leftJoin(logins, eq(logins.accountId, account.id))
          .leftJoin(plays, eq(plays.accountId, account.id))
          .where(matches(tx, query))
          .orderBy(...first, desc(account.createdAt), asc(account.id))
          .limit(query.limit)
          .offset(query.offset);
        const ids = people.map(({ id }) => id);
        if (ids.length === 0) return { total, counts, rows: [] };

        const characters = await tx
          .select({
            accountId: character.accountId,
            id: character.id,
            name: character.name,
            classId: character.classId,
            level: character.level,
          })
          .from(character)
          .where(and(inArray(character.accountId, ids), isNull(character.deletedAt)))
          .orderBy(desc(character.level), asc(character.createdAt), asc(character.id));
        const deleted =
          query.query === null
            ? []
            : await tx
                .select({ accountId: character.accountId, name: character.name })
                .from(character)
                .where(
                  and(
                    inArray(character.accountId, ids),
                    isNotNull(character.deletedAt),
                    isNamed(query.query),
                  ),
                )
                .orderBy(desc(character.deletedAt), asc(character.id));
        const mutes = await mutesOf(tx, ids, now);
        const leaves =
          query.kind === 'guest'
            ? await leavesOf(tx, ids, rules.noviceKeepMs, now)
            : new Map<string, Date>();
        const rows = people.map((row) => {
          const isHis = ({ accountId }: { accountId: string }) => accountId === row.id;
          const person = personOf(
            {
              ...row,
              lastLoginAt: toDate(row.lastLoginAt),
              lastPlayedAt: toDate(row.lastPlayedAt),
            },
            mutes.get(row.id) ?? null,
            leaves.get(row.id) ?? null,
            now,
          );
          const live = characters.filter(isHis);
          return {
            ...person,
            deletedMatch: deletedMatchOf(query.query, {
              email: person.email,
              live: live.map(({ name }) => name),
              deleted: deleted.filter(isHis).map(({ name }) => name),
            }),
            characters: live.map(({ id, name, classId, level }) => ({ id, name, classId, level })),
          };
        });
        return { total, counts, rows };
      }),

    async show(accountId, now) {
      if (!isUuid(accountId)) return null;
      return read(async (tx) => {
        const logins = loginsOf(tx, rules, now, eq(session.accountId, accountId));
        const plays = playsOf(tx, eq(character.accountId, accountId));
        const [row] = await tx
          .select({ ...personColumns, lastLoginAt: logins.at, lastPlayedAt: plays.at })
          .from(account)
          .leftJoin(logins, eq(logins.accountId, account.id))
          .leftJoin(plays, eq(plays.accountId, account.id))
          .where(and(eq(account.id, accountId), isPerson));
        if (!row) return null;
        const stacks = (place: 'bag' | 'equip') =>
          inner<number>(
            sql`select count(*)::int from ${itemInstance} where ${itemInstance.characterId} = ${character.id} and starts_with(${itemInstance.slot}, ${`${place}:`})`,
          );
        const characters = await tx
          .select({
            id: character.id,
            name: character.name,
            classId: character.classId,
            level: character.level,
            currency: character.currency,
            createdAt: character.createdAt,
            updatedAt: character.updatedAt,
            lastSeenAt: character.lastSeenAt,
            deletedAt: character.deletedAt,
            bag: stacks('bag'),
            worn: stacks('equip'),
            chest: inner<number>(
              sql`select count(*)::int from ${itemInstance} join ${itemChest} on ${itemChest.id} = ${itemInstance.chestId} where ${itemChest.characterId} = ${character.id}`,
            ),
          })
          .from(character)
          .where(eq(character.accountId, accountId))
          .orderBy(
            sql`${character.deletedAt} desc nulls first`,
            desc(character.createdAt),
            asc(character.id),
          )
          .limit(ACCOUNTS_LIMITS.maxCharacters);
        const [shared] = await tx
          .select({ currency: itemChest.currency, stacks: count(itemInstance.id) })
          .from(itemChest)
          .leftJoin(itemInstance, eq(itemInstance.chestId, itemChest.id))
          .where(eq(itemChest.accountId, accountId))
          .groupBy(itemChest.id);
        const mutes = await mutesOf(tx, [accountId], now);
        const leaves = await leavesOf(tx, [accountId], rules.noviceKeepMs, now);
        return {
          ...personOf(
            {
              ...row,
              lastLoginAt: toDate(row.lastLoginAt),
              lastPlayedAt: toDate(row.lastPlayedAt),
            },
            mutes.get(row.id) ?? null,
            leaves.get(row.id) ?? null,
            now,
          ),
          characters: characters.map(({ updatedAt, lastSeenAt, ...one }) => ({
            ...one,
            lastPlayedAt: playedAtOf({ ...one, updatedAt, lastSeenAt }),
          })),
          shared: shared ?? null,
        };
      });
    },

    async items(ref) {
      if (!isUuid(ref.account) || (ref.place !== 'shared' && !isUuid(ref.character))) return null;
      return read(async (tx) => {
        const [owner] =
          ref.place === 'shared'
            ? await tx
                .select({ currency: sql<number>`0` })
                .from(account)
                .where(and(eq(account.id, ref.account), isPerson))
            : await tx
                .select({ currency: character.currency })
                .from(character)
                .innerJoin(account, eq(account.id, character.accountId))
                .where(and(eq(character.id, ref.character), eq(account.id, ref.account), isPerson));
        if (!owner) return null;
        const slots = rules.places[ref.place];
        const itemsAt = async (where: SQL) => {
          const items = await tx
            .select({ itemId: itemInstance.itemId, qty: itemInstance.qty, slot: itemInstance.slot })
            .from(itemInstance)
            .where(where);
          return items.sort((a, b) => compareSlotKeys(a.slot, b.slot));
        };
        if (ref.place === 'bag') {
          const items = await itemsAt(eq(itemInstance.characterId, ref.character));
          return { currency: owner.currency, slots, items };
        }
        const [chest] = await tx
          .select({ id: itemChest.id, currency: itemChest.currency })
          .from(itemChest)
          .where(
            ref.place === 'shared'
              ? eq(itemChest.accountId, ref.account)
              : eq(itemChest.characterId, ref.character),
          );
        if (!chest) return { currency: 0, slots, items: [] };
        return {
          currency: chest.currency,
          slots,
          items: await itemsAt(eq(itemInstance.chestId, chest.id)),
        };
      });
    },
  };
}
