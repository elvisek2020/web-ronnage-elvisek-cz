/**
 * M4.16 (ADR 0056): in-memory AccountSettingsRepository with the Drizzle semantics (tests). The rows live
 * in a store of its own, because the memory character repository deletes those of a deleted character
 * like the transaction of `softDelete` does.
 */
import {
  settingKeyOf,
  winnerOf,
  type AccountSettingRecord,
  type AccountSettingsRepository,
} from '../account-settings';
import type { CharacterRepository } from '../characters/types';

/** Account id → `settingKeyOf` → record. */
export type MemoryAccountSettingsStore = Map<string, Map<string, AccountSettingRecord>>;

export const createMemoryAccountSettingsStore = (): MemoryAccountSettingsStore => new Map();

/** What the soft delete of a character does to its rows. */
export function forgetCharacterSettings(
  store: MemoryAccountSettingsStore,
  accountId: string,
  characterId: string,
): void {
  const rows = store.get(accountId);
  for (const [key, row] of rows ?? []) if (row.characterId === characterId) rows?.delete(key);
}

export interface MemoryAccountSettingsRepository extends AccountSettingsRepository {
  /** Test switch: every call fails like a lost database. */
  failing: boolean;
}

export function createMemoryAccountSettingsRepository(
  characters: Pick<CharacterRepository, 'listByAccount'>,
  store: MemoryAccountSettingsStore = createMemoryAccountSettingsStore(),
): MemoryAccountSettingsRepository {
  const livingOf = async (accountId: string): Promise<Set<string>> =>
    new Set((await characters.listByAccount(accountId)).map(({ id }) => id));
  const order = (record: AccountSettingRecord): string =>
    `${record.section}\n${record.characterId ?? ''}`;

  const repository: MemoryAccountSettingsRepository = {
    failing: false,
    async list(accountId) {
      if (repository.failing) throw new Error('memory account settings: failing');
      const living = await livingOf(accountId);
      return [...(store.get(accountId)?.values() ?? [])]
        .filter(({ characterId }) => characterId === null || living.has(characterId))
        .sort((a, b) => (order(a) < order(b) ? -1 : 1))
        .map((record) => structuredClone(record));
    },
    async save(accountId, inputs) {
      if (repository.failing) throw new Error('memory account settings: failing');
      const living = await livingOf(accountId);
      // Synchronous from here: as atomic as the locked transaction.
      const rows = store.get(accountId) ?? new Map<string, AccountSettingRecord>();
      store.set(accountId, rows);
      const wanted = inputs.filter(
        ({ characterId }) => characterId === null || living.has(characterId.toLowerCase()),
      );
      for (const input of wanted) {
        const key = settingKeyOf(input);
        rows.set(key, structuredClone(winnerOf(rows.get(key), input)));
      }
      return wanted.flatMap((input) => structuredClone(rows.get(settingKeyOf(input))) ?? []);
    },
  };
  return repository;
}
