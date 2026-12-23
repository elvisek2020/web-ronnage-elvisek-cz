/**
 * M4.16 (ADR 0056): Drizzle implementation of AccountSettingsRepository. Semantics are documented on
 * the interface in account-settings/types.ts.
 */
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  settingKeyOf,
  winnerOf,
  type AccountSettingRecord,
  type AccountSettingsRepository,
} from '../account-settings';
import type { Db } from './db';
import { isUuid } from './pg-errors';
import { account, accountSetting, character } from './schema';

const recordColumns = {
  section: accountSetting.section,
  characterId: accountSetting.characterId,
  format: accountSetting.format,
  data: accountSetting.data,
  changedAt: accountSetting.changedAt,
};

export function createAccountSettingsRepository(db: Db): AccountSettingsRepository {
  return {
    async list(accountId) {
      if (!isUuid(accountId)) return [];
      return db
        .select(recordColumns)
        .from(accountSetting)
        .leftJoin(character, eq(character.id, accountSetting.characterId))
        .where(
          and(
            eq(accountSetting.accountId, accountId),
            or(
              isNull(accountSetting.characterId),
              and(eq(character.accountId, accountId), isNull(character.deletedAt)),
            ),
          ),
        )
        .orderBy(asc(accountSetting.section), asc(accountSetting.characterId));
    },

    async save(accountId, inputs) {
      if (!isUuid(accountId) || inputs.length === 0) return [];
      return db.transaction(async (tx) => {
        // The lock of `CharacterRepository.create` and `softDelete`: two devices, and a write and the
        // deletion of the character, come one after the other.
        const [owner] = await tx
          .select({ id: account.id })
          .from(account)
          .where(eq(account.id, accountId))
          .for('update');
        if (!owner) return [];

        const living = new Set<string>();
        if (inputs.some((input) => input.characterId !== null)) {
          const rows = await tx
            .select({ id: character.id })
            .from(character)
            .where(and(eq(character.accountId, accountId), isNull(character.deletedAt)));
          for (const { id } of rows) living.add(id);
        }
        const known = await tx
          .select({ id: accountSetting.id, ...recordColumns })
          .from(accountSetting)
          .where(
            and(
              eq(accountSetting.accountId, accountId),
              inArray(accountSetting.section, [...new Set(inputs.map((input) => input.section))]),
            ),
          );
        const rowIds = new Map(known.map((row) => [settingKeyOf(row), row.id]));
        const current = new Map<string, AccountSettingRecord>(
          known.map(({ id: _id, ...record }) => [settingKeyOf(record), record]),
        );

        const wanted = inputs.filter(
          ({ characterId }) => characterId === null || living.has(characterId.toLowerCase()),
        );
        const changed = new Set<string>();
        for (const input of wanted) {
          const key = settingKeyOf(input);
          const stored = current.get(key);
          const winner = winnerOf(stored, input);
          if (winner === stored) continue;
          current.set(key, winner);
          changed.add(key);
        }
        for (const key of changed) {
          const record = current.get(key);
          if (!record) continue;
          const { format, data, changedAt } = record;
          const rowId = rowIds.get(key);
          if (rowId === undefined) {
            await tx.insert(accountSetting).values({ accountId, ...record });
          } else {
            await tx
              .update(accountSetting)
              .set({ format, data, changedAt, updatedAt: sql`now()` })
              .where(eq(accountSetting.id, rowId));
          }
        }
        return wanted.flatMap((input) => current.get(settingKeyOf(input)) ?? []);
      });
    },
  };
}
