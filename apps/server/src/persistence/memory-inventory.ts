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
 */
import { randomUUID } from 'node:crypto';
import {
  applyInventoryOps,
  compareSlotKeys,
  type InventorySnapshot,
  type LedgerEntry,
  recordedLedgerEntries,
} from '@ronnage/shared';
import type {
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
}

export interface MemoryInventoryRepository extends InventoryRepository {
  /** Test helper: the stored inventory (no starter kit grant), null when never loaded/changed. */
  snapshotOf(characterId: string): InventorySnapshot | null;
  /** Test helper: every ledger row, oldest first. */
  readonly ledger: readonly MemoryLedgerRow[];
  /** Test helper: claimed loot keys. */
  readonly lootKeys: ReadonlySet<string>;
  /**
   * Test helper: the next `apply` (or `load`) fails with this reason (one shot). `apply` answers
   * `{ok: false, reason}`; `load` answers null for `not_found` and rejects for every other reason
   * (the room maps a rejected load to 4500).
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

function cloneSnapshot(snapshot: InventorySnapshot): InventorySnapshot {
  return {
    revision: snapshot.revision,
    currency: snapshot.currency,
    items: snapshot.items
      .map((item) => ({ ...item }))
      .sort((a, b) => compareSlotKeys(a.slot, b.slot)),
  };
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

export interface MemoryInventoryOptions {
  /** M6.1: the store shared with the memory quest and character repositories (default: an own one). */
  readonly quests?: MemoryQuestStore;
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
  /** Per-character tail of the "row lock" chain. */
  const locks = new Map<string, Promise<void>>();
  let pendingFailure: CommitFailure | null = null;
  let applyDelayMs = 0;

  /** Runs `task` after every earlier task of the same character (like `SELECT … FOR UPDATE`). */
  function withLock<T>(characterId: string, task: () => Promise<T>): Promise<T> {
    const previous = locks.get(characterId) ?? Promise.resolve();
    const run = previous.then(task);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    locks.set(characterId, tail);
    void tail.then(() => {
      if (locks.get(characterId) === tail) locks.delete(characterId);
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
    meta: Pick<MemoryLedgerRow, 'txId' | 'characterId' | 'reason' | 'sourceRef'>,
  ): void {
    for (const entry of recordedLedgerEntries(entries)) ledger.push({ ...entry, ...meta });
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
              entry.snapshot = result.snapshot;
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
      return withLock(input.characterId, async (): Promise<InventoryApplyResult> => {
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
        if (input.lootKey !== undefined && lootKeys.has(input.lootKey)) {
          return { ok: false, reason: 'already_claimed' };
        }
        const { quest } = input;
        if (quest && quests.done.get(input.characterId)?.has(memoryQuestKey(quest))) {
          return { ok: false, reason: 'already_claimed' };
        }
        const result = applyInventoryOps(entry.snapshot, input.ops, applyOptions());
        if (!result.ok) {
          return {
            ok: false,
            reason: 'invalid_state',
            detail: `op ${result.opIndex}: ${result.detail}`,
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
        entry.snapshot = result.snapshot;
        characters.set(input.characterId, entry);
        appendLedger(result.ledger, {
          txId,
          characterId: input.characterId,
          reason: input.reason,
          sourceRef: input.sourceRef ?? input.lootKey ?? null,
        });
        return {
          ok: true,
          revision: result.snapshot.revision,
          created: result.created.map((created) => ({ ...created })),
          txId,
        };
      });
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
    },
  };
}
