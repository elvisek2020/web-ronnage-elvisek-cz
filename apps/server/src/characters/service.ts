/**
 * Character list/create behind `/api/characters` (docs/milestones/M1.md §3.7–3.8). Starting
 * values come from content (level-1 maxHp/maxMp from `derivePlayerStats` since M4, the class
 * starting zone and its spawn point) and
 * the rules from `balance.character`; nothing here is a magic number. M4.3 (spec §6.2, ADR 0015):
 * the requested appearance is validated against `content/appearance.yaml` and stored complete;
 * summaries carry the resolved appearance (class defaults for characters created before M4.3).
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { type CharacterSummary, confirmNameMatches, type HttpErrorParams } from '@ronnage/protocol';
import {
  type AppearanceRules,
  appearanceRulesOf,
  characterNameRules,
  derivePlayerStats,
  resolveAppearance,
  validateAppearance,
  validateCharacterName,
} from '@ronnage/shared';
import { CharacterDeletionGate } from './presence-gate';
import type { CharacterRecord, CharacterRepository } from './types';

export type CreateCharacterError =
  | 'class_unknown'
  | 'appearance_invalid'
  | 'character_name_invalid'
  | 'character_name_reserved'
  | 'character_name_taken'
  | 'character_limit_reached';

/** `outcome` is the `charactersCreated{result}` metric label. */
export type CreateCharacterOutcome =
  | {
      ok: true;
      character: CharacterSummary;
      /** M4.9: the account's first character (newcomer funnel `character_created`). */
      firstOfAccount: boolean;
    }
  | {
      ok: false;
      error: CreateCharacterError;
      params?: HttpErrorParams;
      outcome: 'class_unknown' | 'appearance_invalid' | 'invalid' | 'reserved' | 'taken' | 'limit';
    };

/**
 * M4.11 (ADR 0042): result of `CharacterService.delete`; `outcome` is the
 * `charactersDeleted{result}` metric label.
 */
export type DeleteCharacterOutcome =
  | { ok: true }
  | {
      ok: false;
      error: 'not_found' | 'character_confirm_mismatch' | 'character_online';
      outcome: 'not_found' | 'confirm_mismatch' | 'online';
    };

export interface CharacterService {
  /** Characters of the account, oldest first, plus the per-account maximum. */
  list(accountId: string): Promise<{ characters: CharacterSummary[]; maxCharacters: number }>;
  create(
    accountId: string,
    request: {
      name: string;
      classId: string;
      /** M4.3: requested `slot -> option`; absent slots take the class defaults. */
      appearance?: Readonly<Record<string, string>> | undefined;
    },
  ): Promise<CreateCharacterOutcome>;
  /**
   * M4.11 (ADR 0042, docs/milestones/M4.11.md §8.3–§8.4): soft-deletes a live character of the
   * account when `confirmName` matches its name (`confirmNameMatches`) and the zone does not hold
   * it (`CharacterDeletionGate`). The checks run synchronously under the DB row locks.
   */
  delete(
    accountId: string,
    characterId: string,
    confirmName: string,
  ): Promise<DeleteCharacterOutcome>;
}

/** M4.3: `appearance` is resolved against the current catalog (never the raw stored value). */
export function toCharacterSummary(
  record: CharacterRecord,
  appearanceRules: AppearanceRules,
): CharacterSummary {
  return {
    id: record.id,
    name: record.name,
    classId: record.classId,
    level: record.level,
    zoneId: record.zoneId,
    appearance: resolveAppearance(record.appearance, appearanceRules, record.classId),
    ...(record.lastPlayedAt ? { lastPlayedAt: record.lastPlayedAt.toISOString() } : {}),
  };
}

export function createCharacterService(deps: {
  characters: CharacterRepository;
  content: ContentBundle;
  /** M4.11: the process' deletion gate; absent (HTTP-only tests) = a private one, nobody present. */
  gate?: CharacterDeletionGate;
}): CharacterService {
  const { characters, content } = deps;
  const gate = deps.gate ?? new CharacterDeletionGate();
  const rules = content.balance.character;
  const nameRules = characterNameRules(rules);
  const maxPerAccount = rules.max_per_account;
  const appearanceRules = appearanceRulesOf(content);
  const summary = (record: CharacterRecord) => toCharacterSummary(record, appearanceRules);

  return {
    async list(accountId) {
      const records = await characters.listByAccount(accountId);
      // Entering saves nothing: a character still in the zone counts as played since it came in.
      const played = (record: CharacterRecord): CharacterRecord => {
        const enteredAt = gate.enteredAtMs(record.id);
        return enteredAt === null || enteredAt <= (record.lastPlayedAt?.getTime() ?? 0)
          ? record
          : { ...record, lastPlayedAt: new Date(enteredAt) };
      };
      return {
        characters: records.map((record) => summary(played(record))),
        maxCharacters: maxPerAccount,
      };
    },

    async create(accountId, request): Promise<CreateCharacterOutcome> {
      const characterClass = Object.hasOwn(content.classes, request.classId)
        ? content.classes[request.classId]
        : undefined;
      if (!characterClass) return { ok: false, error: 'class_unknown', outcome: 'class_unknown' };

      // M4.3: before the name, so a bad appearance never costs a name check or a DB round trip.
      const appearance = validateAppearance(request.appearance, appearanceRules, characterClass.id);
      if (!appearance.ok) {
        return {
          ok: false,
          error: 'appearance_invalid',
          ...(appearance.slot === undefined ? {} : { params: { slot: appearance.slot } }),
          outcome: 'appearance_invalid',
        };
      }

      const name = validateCharacterName(request.name, nameRules);
      if (!name.ok) {
        return name.reason === 'reserved'
          ? { ok: false, error: 'character_name_reserved', outcome: 'reserved' }
          : {
              ok: false,
              error: 'character_name_invalid',
              params: { min: nameRules.minLength, max: nameRules.maxLength },
              outcome: 'invalid',
            };
      }

      const zone = content.zones[characterClass.starting_zone];
      if (!zone) {
        // content-build validates references, so this is a broken bundle, not a client error.
        throw new Error(
          `class ${characterClass.id} starts in unknown zone ${characterClass.starting_zone}`,
        );
      }

      // M4: start at full level-1 derived HP/MP (attributes change them from the class base).
      const start = derivePlayerStats(characterClass, 1, content.balance);
      const created = await characters.create(
        {
          accountId,
          name: name.name,
          nameKey: name.key,
          classId: characterClass.id,
          zoneId: zone.id,
          x: zone.spawn_point.x,
          z: zone.spawn_point.z,
          hp: start.maxHp,
          mp: start.maxMp,
          appearance: appearance.appearance,
        },
        maxPerAccount,
      );
      if (created.ok) {
        return {
          ok: true,
          character: summary(created.character),
          firstOfAccount: created.firstOfAccount,
        };
      }
      return created.reason === 'name_taken'
        ? { ok: false, error: 'character_name_taken', outcome: 'taken' }
        : {
            ok: false,
            error: 'character_limit_reached',
            params: { max: maxPerAccount },
            outcome: 'limit',
          };
    },

    async delete(accountId, characterId, confirmName): Promise<DeleteCharacterOutcome> {
      // Set by `decide` (a holder object: TS does not track assignments inside callbacks).
      const mark: { finish: ((committed: boolean) => void) | null } = { finish: null };
      try {
        const result = await characters.softDelete(accountId, characterId, (record) => {
          if (!confirmNameMatches(confirmName, record.name)) return 'confirm_mismatch';
          // Presence check and the "deleting" mark in one synchronous step (no race with joins).
          mark.finish = gate.tryBeginDelete(record.id);
          return mark.finish ? 'ok' : 'online';
        });
        mark.finish?.(result.ok);
        if (result.ok) return { ok: true };
        switch (result.reason) {
          case 'confirm_mismatch':
            return { ok: false, error: 'character_confirm_mismatch', outcome: 'confirm_mismatch' };
          case 'online':
            return { ok: false, error: 'character_online', outcome: 'online' };
          default:
            return { ok: false, error: 'not_found', outcome: 'not_found' };
        }
      } catch (error) {
        mark.finish?.(false);
        throw error;
      }
    },
  };
}
