/** M4.16 (ADR 0056): the in-memory AccountSettingsRepository against the shared cases. */
import { randomUUID } from 'node:crypto';
import { describe } from 'vitest';
import {
  createMemoryAccountSettingsRepository,
  createMemoryAccountSettingsStore,
  createMemoryCharacterRepository,
} from '../src/persistence';
import { accountSettingsCases } from './account-settings-cases';

describe('memory AccountSettingsRepository', () => {
  const settings = createMemoryAccountSettingsStore();
  const characters = createMemoryCharacterRepository({ settings });
  accountSettingsCases(() => ({
    repo: createMemoryAccountSettingsRepository(characters, settings),
    newAccount: () => Promise.resolve(randomUUID()),
    async newCharacter(accountId) {
      const name = `n${randomUUID()}`;
      const created = await characters.create(
        {
          accountId,
          name,
          nameKey: name,
          classId: 'class.warden',
          zoneId: 'zone.test',
          x: 1,
          z: 2,
          hp: 10,
          mp: 5,
        },
        10,
      );
      if (!created.ok) throw new Error(created.reason);
      return created.character.id;
    },
    async deleteCharacter(accountId, characterId) {
      await characters.softDelete(accountId, characterId, () => 'ok');
    },
  }));
});
