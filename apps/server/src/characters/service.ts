/**
 * Character list/create behind `/api/characters` (docs/milestones/M1.md §3.7–3.8). Starting
 * values come from content (level-1 maxHp/maxMp from `derivePlayerStats` since M4, the class
 * starting zone and its spawn point) and
 * the rules from `balance.character`; nothing here is a magic number. M4.3 (spec §6.2, ADR 0015):
 * the requested appearance is validated against `content/appearance.yaml` and stored complete;
 * summaries carry the resolved appearance (class defaults for characters created before M4.3).
 */
import type { ContentBundle, EquipSlot } from '@ronnage/content-schema';
import {
  type CharacterSummary,
  confirmNameMatches,
  encodeWorn,
  type HttpErrorParams,
} from '@ronnage/protocol';
import {
  type AppearanceRules,
  appearanceRulesOf,
  characterNameRules,
  type GuestNames,
  guestNamesOf,
  parseSlotKey,
  planStarterKit,
  resolveAppearance,
  validateNewCharacterName,
} from '@ronnage/shared';
import type { InventoryRepository } from '../inventory/types';
import { type Logger, loggableError } from '../logger';
import { newCharacterStart, type NewCharacterRequest } from './new-character';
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

type CreateFailure = Extract<CreateCharacterOutcome, { ok: false }>;
type OwnName = { ok: true; name: string; key: string } | CreateFailure;

/** G1 (ADR 0098): result of `CharacterService.chooseName`. */
export type ChooseNameOutcome =
  | { ok: true; character: CharacterSummary }
  | {
      ok: false;
      error:
        | 'not_found'
        | 'character_online'
        | 'name_already_chosen'
        | 'character_name_invalid'
        | 'character_name_reserved'
        | 'character_name_taken';
      params?: HttpErrorParams;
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
  /** Characters of the account, oldest first, plus the per-account maximum (1 for a guest, G1). */
  list(
    accountId: string,
    owner?: { readonly guest: boolean },
  ): Promise<{ characters: CharacterSummary[]; maxCharacters: number }>;
  create(
    accountId: string,
    request: NewCharacterRequest & { readonly name: string },
  ): Promise<CreateCharacterOutcome>;
  /**
   * G1 (ADR 0098): the own name of a live character that still has a given one, once, while the zone does not hold it (it would play on
   * under the old one). A join that read the old name meanwhile is refused by the gate, like one of a deleted character.
   */
  chooseName(accountId: string, characterId: string, name: string): Promise<ChooseNameOutcome>;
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

const CHOOSE_NAME_ERRORS = {
  not_found: 'not_found',
  online: 'character_online',
  already_chosen: 'name_already_chosen',
  name_taken: 'character_name_taken',
} as const;

type Equipped = Readonly<Partial<Record<EquipSlot, string>>>;

/** M6.5: `equipped` = item ids on the body, for the picture in the lobby; null = nobody knows. */
export function gearOf(equipped: Equipped | null): Pick<CharacterSummary, 'gear'> {
  if (!equipped) return {};
  const { right_hand: weapon = '', left_hand: offhand = '' } = equipped;
  return { gear: { weapon, offhand, worn: encodeWorn(equipped) } };
}

/** M4.3: `appearance` is resolved against the current catalog (never the raw stored value). */
export function toCharacterSummary(
  record: CharacterRecord,
  appearanceRules: AppearanceRules,
  equipped: Equipped | null = null,
  /** G1 (ADR 0098): `guestNamesOf(content.guests)`; whoever has one of these names is silent and may choose his own. */
  givenNames?: Pick<GuestNames, 'has'>,
): CharacterSummary {
  return {
    id: record.id,
    name: record.name,
    classId: record.classId,
    level: record.level,
    zoneId: record.zoneId,
    appearance: resolveAppearance(record.appearance, appearanceRules, record.classId),
    ...(record.lastPlayedAt ? { lastPlayedAt: record.lastPlayedAt.toISOString() } : {}),
    ...gearOf(equipped),
    ...(givenNames?.has(record.name) ? { nameGiven: true } : {}),
  };
}

export function createCharacterService(deps: {
  characters: CharacterRepository;
  content: ContentBundle;
  /** M4.11: the process' deletion gate; absent (HTTP-only tests) = a private one, nobody present. */
  gate?: CharacterDeletionGate;
  /** M6.5 (ADR 0084): what the characters wear; absent (HTTP-only tests) = the list does not say. */
  inventory?: Pick<InventoryRepository, 'equippedOf'>;
  logger?: Logger;
}): CharacterService {
  const { characters, content, inventory } = deps;
  const gate = deps.gate ?? new CharacterDeletionGate();
  const rules = content.balance.character;
  const nameRules = characterNameRules(rules);
  const maxPerAccount = rules.max_per_account;
  const appearanceRules = appearanceRulesOf(content);
  const givenNames = guestNamesOf(content.guests);
  const summary = (record: CharacterRecord, equipped: Equipped | null = null) =>
    toCharacterSummary(record, appearanceRules, equipped, givenNames);

  /** Item ids per character that wears or holds something; null = unknown, the list goes out without them. */
  const equippedOf = async (records: readonly CharacterRecord[]) => {
    if (!inventory) return null;
    try {
      return await inventory.equippedOf(records.map(({ id }) => id));
    } catch (error) {
      deps.logger?.warn({ err: loggableError(error) }, 'equipment of the character list not read');
      return null;
    }
  };

  /** A character that never entered the world gets its starter kit there: the lobby shows it already. */
  const starterEquipment = (classId: string): Equipped => {
    const kit = planStarterKit(
      content.classes[classId]?.starting_items ?? [],
      content.items,
      classId,
      { bagSlots: 0, maxStack: 1 },
    );
    return Object.fromEntries(
      kit.flatMap(({ slot, itemId }) => {
        const parsed = parseSlotKey(slot);
        return parsed?.kind === 'equip' ? [[parsed.slot, itemId]] : [];
      }),
    );
  };

  /** A name somebody may choose for himself; the ones of guests (G1) are only ever given. */
  const ownName = (raw: string): OwnName => {
    const name = validateNewCharacterName(raw, nameRules);
    if (name.ok && !givenNames.resembles(name.name)) return name;
    return name.ok || name.reason === 'reserved'
      ? { ok: false, error: 'character_name_reserved', outcome: 'reserved' }
      : {
          ok: false,
          error: 'character_name_invalid',
          params: { min: nameRules.minLength, max: nameRules.maxLength },
          outcome: 'invalid',
        };
  };

  return {
    async list(accountId, owner) {
      const records = await characters.listByAccount(accountId);
      // Entering saves nothing: a character still in the zone counts as played since it came in.
      const played = (record: CharacterRecord): CharacterRecord => {
        const enteredAt = gate.enteredAtMs(record.id);
        return enteredAt === null || enteredAt <= (record.lastPlayedAt?.getTime() ?? 0)
          ? record
          : { ...record, lastPlayedAt: new Date(enteredAt) };
      };
      const equipped = await equippedOf(records);
      return {
        characters: records.map((stored) => {
          const record = played(stored);
          const kit = record.lastPlayedAt === null ? starterEquipment(record.classId) : {};
          return summary(record, equipped && (equipped.get(record.id) ?? kit));
        }),
        maxCharacters: owner?.guest ? 1 : maxPerAccount,
      };
    },

    async create(accountId, request): Promise<CreateCharacterOutcome> {
      // M4.3: class and look before the name, so a bad one never costs a name check or a DB round trip.
      const planned = newCharacterStart(content, request);
      if (!planned.ok) return { ...planned, outcome: planned.error };

      const name = ownName(request.name);
      if (!name.ok) return name;

      const created = await characters.create(
        { ...planned.start, accountId, name: name.name, nameKey: name.key },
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

    async chooseName(accountId, characterId, raw): Promise<ChooseNameOutcome> {
      const name = ownName(raw);
      if (!name.ok) {
        const { params, outcome } = name;
        const error = outcome === 'reserved' ? 'character_name_reserved' : 'character_name_invalid';
        return { ok: false, error, ...(params ? { params } : {}) };
      }
      const mark: { finish: ((committed: boolean) => void) | null } = { finish: null };
      let committed = false;
      let given = '';
      try {
        const result = await characters.chooseName(
          accountId,
          characterId,
          { name: name.name, nameKey: name.key },
          (record) => {
            given = record.name;
            if (!givenNames.has(given)) return 'already_chosen';
            mark.finish = gate.tryBeginDelete(record.id);
            return mark.finish ? 'ok' : 'online';
          },
        );
        committed = result.ok;
        if (result.ok) {
          // The given name is free again and the next guest may get it: whoever looks for the one from before finds him here.
          deps.logger?.info({ accountId, characterId, given }, 'own name instead of a given one');
          return { ok: true, character: summary(result.character) };
        }
        return { ok: false, error: CHOOSE_NAME_ERRORS[result.reason] };
      } finally {
        mark.finish?.(committed);
      }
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
