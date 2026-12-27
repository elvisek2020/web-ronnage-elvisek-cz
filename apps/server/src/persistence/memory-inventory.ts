/**
 * In-memory InventoryService (M5, docs/milestones/M5.md §6.1) for the zone room tests and
 * `test/fixtures.ts testDeps`. Same semantics as the Drizzle repository (both run
 * `applyInventoryOps`; contract cases in `test/inventory-repository-cases.ts`). Characters are
 * implicit: an unknown character id is an existing character with an empty inventory and
 * `starter_kit_at` null, unless `forgetCharacter` says otherwise.
 *
 * Concurrency mirrors the row lock of the Drizzle repository: `load` and `apply` of one character
 * run one after another (a per-character promise chain), and the loot key check + insert happens
 * without an `await` in between, so two concurrent pickups of the same drop can never both win.
 *
 * M6.5 (ADR 0083): chests, with a second row of locks behind the first one (character, then ONE chest, like
 * in the database). Whose account a character is on says `accountOf`; without it every character is alone.
 */
import { randomUUID } from 'node:crypto';
import type { EquipSlot } from '@ronnage/content-schema';
import {
  applyInventoryOps,
  type ChestKind,
  type ChestSnapshot,
  compareSlotKeys,
  type InventoryItem,
  type InventorySnapshot,
  type LedgerEntry,
  parseSlotKey,
  recordedLedgerEntries,
  temperedBuckles,
} from '@ronnage/shared';
import { applyMutation, buckleInputError, chestInputError } from '../inventory/chest-move';
import type {
  CharacterChests,
  CommitFailure,
  InventoryApplyResult,
  InventoryMutationInput,
  InventoryRepository,
  InventoryRules,
  LedgerReason,
} from '../inventory/types';
import { createMemoryQuestStore, memoryQuestKey, type MemoryQuestStore } from './memory-quests';

/** One stored ledger row of the memory repository. */
export interface MemoryLedgerRow extends LedgerEntry {
  txId: string;
  characterId: string;
  reason: LedgerReason;
  sourceRef: string | null;
  /** M6.5: the side of this chest; absent = of the character. */
  chestId?: string;
}

export interface MemoryInventoryRepository extends InventoryRepository {
  /** Test helper: the stored inventory (no starter kit grant), null when never loaded/changed. */
  snapshotOf(characterId: string): InventorySnapshot | null;
  /** Test helper (M6.5): the stored chest, null when the character never opened it. */
  chestOf(characterId: string, kind: ChestKind): ChestSnapshot | null;
  /** Test helper: every ledger row, oldest first (M6.5: of the chests too, `chestId`). */
  readonly ledger: readonly MemoryLedgerRow[];
  /** Test helper: claimed loot keys. */
  readonly lootKeys: ReadonlySet<string>;
  /**
   * Test helper: the next `apply` (or `load`, `openChests`, `equippedOf`) fails with this reason (one shot).
   * `apply` answers `{ok: false, reason}`; `load` and `openChests` answer null for `not_found`, and every
   * other failure rejects (the room maps a rejected load to 4500).
   */
  failNext(reason: CommitFailure): void;
  /** Test helper: delays every `apply` by this many ms (concurrency tests); 0 = none. */
  setApplyDelayMs(ms: number): void;
  /** Test helper: the character no longer exists (`load` → null, `apply` → `not_found`). */
  forgetCharacter(characterId: string): void;
}

interface StoredCharacter {
  snapshot: InventorySnapshot;
  starterKitGranted: boolean;
}

const cloneItems = (items: readonly InventoryItem[]): InventoryItem[] =>
  items.map((item) => ({ ...item })).sort((a, b) => compareSlotKeys(a.slot, b.slot));

function cloneSnapshot(snapshot: InventorySnapshot): InventorySnapshot {
  return {
    revision: snapshot.revision,
    currency: snapshot.currency,
    items: cloneItems(snapshot.items),
    ...(snapshot.buckles && { buckles: { ...snapshot.buckles } }),
  };
}

const cloneChest = (chest: ChestSnapshot): ChestSnapshot => ({
  ...chest,
  items: cloneItems(chest.items),
});

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

export interface MemoryInventoryOptions {
  /** M6.1: the store shared with the memory quest and character repositories (default: an own one). */
  readonly quests?: MemoryQuestStore;
  /** M6.5: the account of a character (its shared chest); default: every character has its own one. */
  readonly accountOf?: (characterId: string) => string;
}

export function createMemoryInventoryRepository(
  rules: InventoryRules,
  options: MemoryInventoryOptions = {},
): MemoryInventoryRepository {
  const quests = options.quests ?? createMemoryQuestStore();
  const characters = new Map<string, StoredCharacter>();
  const forgotten = new Set<string>();
  const ledger: MemoryLedgerRow[] = [];
  const lootKeys = new Set<string>();
  const accountOf = options.accountOf ?? ((characterId: string) => `alone:${characterId}`);
  /** `own:<character>` and `shared:<account>` → the chest. */
  const chests = new Map<string, ChestSnapshot>();
  const chestKey = (characterId: string, kind: ChestKind) =>
    kind === 'own' ? `own:${characterId}` : `shared:${accountOf(characterId)}`;
  /** Tail of the "row lock" chain per character id and `chest <id>`. */
  const locks = new Map<string, Promise<void>>();
  let pendingFailure: CommitFailure | null = null;
  let applyDelayMs = 0;

  /** Runs `task` after every earlier task of the same row (like `SELECT … FOR UPDATE`). */
  function withLock<T>(row: string, task: () => Promise<T>): Promise<T> {
    const previous = locks.get(row) ?? Promise.resolve();
    const run = previous.then(task);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    locks.set(row, tail);
    void tail.then(() => {
      if (locks.get(row) === tail) locks.delete(row);
    });
    return run;
  }

  function takeFailure(): CommitFailure | null {
    const failure = pendingFailure;
    pendingFailure = null;
    return failure;
  }

  function stored(characterId: string): StoredCharacter {
    return (
      characters.get(characterId) ?? {
        snapshot: { revision: 0, currency: 0, items: [] },
        starterKitGranted: false,
      }
    );
  }

  function appendLedger(
    entries: readonly LedgerEntry[],
    { chestId, ...meta }: Omit<MemoryLedgerRow, keyof LedgerEntry>,
  ): void {
    for (const entry of recordedLedgerEntries(entries)) {
      const side = entry.owner === 'chest' && chestId !== undefined ? { chestId } : {};
      ledger.push({ ...entry, ...meta, ...side });
    }
  }

  /** The chest of a mutation when the character reaches it (own or of its account). */
  function reachableChest(characterId: string, chestId: string): ChestSnapshot | null {
    for (const kind of ['own', 'shared'] as const) {
      const chest = chests.get(chestKey(characterId, kind));
      if (chest?.chestId === chestId) return chest;
    }
    return null;
  }

  function chestFor(characterId: string, kind: ChestKind): ChestSnapshot {
    const key = chestKey(characterId, kind);
    let chest = chests.get(key);
    if (!chest) {
      chest = { chestId: randomUUID(), kind, revision: 0, currency: 0, items: [] };
      chests.set(key, chest);
    }
    return chest;
  }

  const applyOptions = () => ({
    bagSlots: rules.bagSlots,
    maxStackOf: (itemId: string) => rules.maxStackOf(itemId),
    newInstanceId: () => randomUUID(),
  });

  return {
    load(characterId, starterKit) {
      return withLock(characterId, () => {
        const failure = takeFailure();
        if (failure === 'not_found' || forgotten.has(characterId)) return Promise.resolve(null);
        if (failure !== null) {
          return Promise.reject(new Error(`memory inventory: load failed (${failure})`));
        }
        const entry = stored(characterId);
        if (!entry.starterKitGranted) {
          entry.starterKitGranted = true;
          if (starterKit.length > 0) {
            const result = applyInventoryOps(entry.snapshot, starterKit, applyOptions());
            // A kit that no longer fits is skipped (the flag is set anyway, like the Drizzle
            // repository), so a broken kit can never block the character.
            if (result.ok) {
              entry.snapshot = { ...result.snapshot, buckles: entry.snapshot.buckles };
              appendLedger(result.ledger, {
                txId: randomUUID(),
                characterId,
                reason: 'starter_kit',
                sourceRef: null,
              });
            }
          }
          characters.set(characterId, entry);
        }
        return Promise.resolve(cloneSnapshot(entry.snapshot));
      });
    },

    apply(input: InventoryMutationInput): Promise<InventoryApplyResult> {
      const wrong = chestInputError(input) ?? buckleInputError(input);
      if (wrong !== null) {
        return Promise.resolve({ ok: false, reason: 'invalid_state', detail: wrong });
      }
      const transaction = async (): Promise<InventoryApplyResult> => {
        if (applyDelayMs > 0) await sleep(applyDelayMs);
        const failure = takeFailure();
        if (failure !== null) return { ok: false, reason: failure, detail: 'failNext' };
        if (forgotten.has(input.characterId)) return { ok: false, reason: 'not_found' };
        const entry = stored(input.characterId);
        if (entry.snapshot.revision !== input.expectedRevision) {
          return {
            ok: false,
            reason: 'conflict',
            detail: `revision ${entry.snapshot.revision} != ${input.expectedRevision}`,
          };
        }
        const chest = input.chest ? reachableChest(input.characterId, input.chest.chestId) : null;
        if (input.chest) {
          if (!chest) return { ok: false, reason: 'not_found', detail: 'chest' };
          if (chest.revision !== input.chest.expectedRevision) {
            return {
              ok: false,
              reason: 'chest_conflict',
              detail: `chest revision ${chest.revision} != ${input.chest.expectedRevision}`,
            };
          }
        }
        if (input.lootKey !== undefined && lootKeys.has(input.lootKey)) {
          return { ok: false, reason: 'already_claimed' };
        }
        const { quest } = input;
        if (quest && quests.done.get(input.characterId)?.has(memoryQuestKey(quest))) {
          return { ok: false, reason: 'already_claimed' };
        }
        const result = applyMutation(entry.snapshot, chest, input.ops, rules, randomUUID);
        if (!result.ok) {
          return {
            ok: false,
            reason: 'invalid_state',
            detail: `op ${result.opIndex}: ${result.detail}`,
          };
        }
        // V3: like the row the Drizzle repository writes in the same transaction.
        const { buckle } = input;
        const { buckles: before } = entry.snapshot;
        const buckles = buckle ? temperedBuckles(before, buckle) : before;
        if (buckles === null) {
          return {
            ok: false,
            reason: 'invalid_state',
            detail: `buckle ${buckle?.slot}: ${buckle?.step} is not the next step`,
          };
        }
        const txId = randomUUID();
        if (input.lootKey !== undefined) lootKeys.add(input.lootKey);
        if (quest) {
          let done = quests.done.get(input.characterId);
          if (!done) {
            done = new Map();
            quests.done.set(input.characterId, done);
          }
          const { questId, period, xp, sp } = quest;
          done.set(memoryQuestKey(quest), { questId, period, xp, sp, xpApplied: false });
          quests.active.get(input.characterId)?.delete(questId);
        }
        if (input.answer !== undefined) quests.answered?.(input.characterId, input.answer);
        entry.snapshot = { ...result.bag, buckles };
        characters.set(input.characterId, entry);
        if (chest && result.chest) Object.assign(chest, result.chest);
        appendLedger(result.ledger, {
          txId,
          characterId: input.characterId,
          reason: input.reason,
          sourceRef: input.sourceRef ?? input.lootKey ?? null,
          ...(chest ? { chestId: chest.chestId } : {}),
        });
        return {
          ok: true,
          revision: result.bag.revision,
          created: result.created.map((created) => ({ ...created })),
          txId,
        };
      };
      return withLock(input.characterId, () =>
        input.chest ? withLock(`chest ${input.chest.chestId}`, transaction) : transaction(),
      );
    },

    openChests(characterId) {
      return withLock(characterId, (): Promise<CharacterChests | null> => {
        const failure = takeFailure();
        if (failure === 'not_found' || forgotten.has(characterId)) return Promise.resolve(null);
        if (failure !== null) {
          return Promise.reject(new Error(`memory inventory: openChests failed (${failure})`));
        }
        // No `await` in between, so all three are one state.
        return Promise.resolve({
          bag: cloneSnapshot(stored(characterId).snapshot),
          own: cloneChest(chestFor(characterId, 'own')),
          shared: cloneChest(chestFor(characterId, 'shared')),
        });
      });
    },

    equippedOf(characterIds) {
      const failure = takeFailure();
      if (failure !== null) {
        return Promise.reject(new Error(`memory inventory: read failed (${failure})`));
      }
      const worn = new Map<string, Partial<Record<EquipSlot, string>>>();
      for (const id of characterIds) {
        for (const { slot, itemId } of characters.get(id)?.snapshot.items ?? []) {
          const place = parseSlotKey(slot);
          if (place?.kind === 'equip') worn.set(id, { ...worn.get(id), [place.slot]: itemId });
        }
      }
      return Promise.resolve(worn);
    },

    chestOf(characterId, kind) {
      const chest = chests.get(chestKey(characterId, kind));
      return chest ? cloneChest(chest) : null;
    },

    snapshotOf(characterId) {
      const entry = characters.get(characterId);
      return entry ? cloneSnapshot(entry.snapshot) : null;
    },
    get ledger() {
      return ledger;
    },
    get lootKeys() {
      return lootKeys;
    },
    failNext(reason) {
      pendingFailure = reason;
    },
    setApplyDelayMs(ms) {
      if (!Number.isFinite(ms) || ms < 0) throw new RangeError(`bad apply delay ${ms}`);
      applyDelayMs = ms;
    },
    forgetCharacter(characterId) {
      forgotten.add(characterId);
      characters.delete(characterId);
      chests.delete(chestKey(characterId, 'own'));
    },
  };
}
