/**
 * M5 test double of the server's InventoryService (docs/milestones/M5.md §4.6): an in-memory
 * "database" that answers every `inventory.mutation_requested` with `inventory.commit`, exactly
 * like the room adapter does after its DB transaction. Deterministic (instance ids from a counter,
 * commits after a fixed number of ticks), so scenario tests and the sim-runner stay reproducible.
 * Pure like the rest of sim; never imported by production code.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  applyChestOps,
  applyInventoryOps,
  compareSlotKeys,
  ledgerOfOwner,
  temperedBuckles,
  type ChestKind,
  type ChestSnapshot,
  type InventorySnapshot,
  type LedgerEntry,
} from '@ronnage/shared';
import type { Command, EntityId, Simulation, TickReport } from '../core';
import { CHEST_COMMANDS, type ChestLoadedPayload } from '../modules/chest';
import {
  chestPlacesOf,
  INVENTORY_COMMANDS,
  inventorySnapshotOf,
  type CommitFailure,
  type CommitPayload,
  type InventoryMutation,
  type InventoryMutationReason,
} from '../modules/inventory';
import { Player } from '../modules/presence';

/** One ledger row of the fake DB (the service adds the reason, the tx and the loot key). */
export interface FakeLedgerRow extends LedgerEntry {
  mutationId: number;
  reason: InventoryMutationReason;
  /** `run:<lootId>` for loot pickups, `sourceRef` otherwise (null without either; M5.1 event
   * rewards: `event:<eventId>#<runId>`). */
  sourceRef: string | null;
}

export interface AutoCommitOptions {
  /**
   * Ticks between the request and the commit: the commit is dispatched in step
   * `requestTick + 1 + delayTicks` (default 0 = the next step, like a fast DB).
   */
  delayTicks?: number;
  /** M6.5: the account of a character (its shared chest); default: every character has its own one. */
  accountOf?: (characterId: string) => string;
}

export interface AutoCommitInventory {
  /** The next mutation fails with `reason` (nothing is written), e.g. `db_error`, `already_claimed`. */
  failNext(reason: CommitFailure): void;
  /** M6.5: the next mutation is written, but its answer is lost (`db_error`). */
  loseNextAnswer(): void;
  /** M6.5: the next `chest.load_requested` finds no database (`chests: null`, no bag). */
  failNextRead(): void;
  /** M6.5: the stored chest (things sorted by place); it exists from the first use on. */
  chestOf(characterId: string, kind: ChestKind): ChestSnapshot;
  /** M6.5: every chest used so far with the ledger rows of its side, in commit order. */
  chests(): ReadonlyArray<{ chest: ChestSnapshot; ledger: readonly FakeLedgerRow[] }>;
  /** Change the commit delay of later mutations. */
  setDelayTicks(ticks: number): void;
  /** Ledger rows of the side of a character in commit order (synthetic `create` rows for its spawn items). */
  ledgerOf(characterId: string): readonly FakeLedgerRow[];
  /** The fake DB snapshot of a character (items sorted by slot), undefined when unknown. */
  snapshotOf(characterId: string): InventorySnapshot | undefined;
  /**
   * Every claim key the fake DB committed (`run:<lootId>`, M5.1 `event:<runId>:<characterId>`,
   * M6 `buyback:<entryId>`, M6.1 `quest:<characterId>:<questId>|<period>`), in commit order.
   */
  lootKeys(): readonly string[];
  /** Counters for summaries. */
  readonly stats: {
    requested: number;
    committed: number;
    failed: Record<string, number>;
  };
  /** Stops answering (later requests stay pending). */
  detach(): void;
}

/** Instance id `00000000-0000-4000-8000-<12-digit counter>` (a valid v4-shaped UUID). */
export function fakeInstanceId(counter: number): string {
  return `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
}

function cloneSnapshot(snapshot: InventorySnapshot): InventorySnapshot {
  return {
    revision: snapshot.revision,
    currency: snapshot.currency,
    items: snapshot.items
      .map((item) => ({ ...item }))
      .sort((a, b) => compareSlotKeys(a.slot, b.slot)),
    ...(snapshot.buckles && { buckles: { ...snapshot.buckles } }),
  };
}

const cloneChest = (chest: ChestSnapshot): ChestSnapshot => ({
  ...chest,
  items: cloneSnapshot(chest).items,
});

function maxStackOf(content: ContentBundle, itemId: string): number {
  const item = Object.hasOwn(content.items, itemId) ? content.items[itemId] : undefined;
  return item?.stackable === true ? content.balance.inventory.max_stack : 1;
}

/**
 * Attaches the fake InventoryService to `sim`: it seeds a character's DB row from the first
 * `inventory.loaded` (with synthetic `create`/`currency` ledger rows, so ledger totals equal the
 * holdings from the start), applies every requested mutation at request time with
 * `applyInventoryOps` (conflict, loot key and failure checks like the real service) and enqueues
 * `inventory.commit` for the step `requestTick + 1 + delayTicks`. M6.5: it reads the chests for `chest.load_requested` the same
 * way (as they are at the request, answered after the delay). Wraps `sim.step` to enqueue
 * delayed commits right before the step that is due.
 */
export function autoCommitInventory(
  sim: Simulation,
  options: AutoCommitOptions = {},
): AutoCommitInventory {
  const db = new Map<string, InventorySnapshot>();
  const ledger = new Map<string, FakeLedgerRow[]>();
  const keys = new Set<string>();
  const keyOrder: string[] = [];
  let delayTicks = Math.max(0, Math.floor(options.delayTicks ?? 0));
  let nextInstance = 1;
  let failure: CommitFailure | null = null;
  let answerLost = false;
  let readFails = false;
  const chests = new Map<string, { chest: ChestSnapshot; ledger: FakeLedgerRow[] }>();
  let attached = true;
  const due: Array<{ tick: number; command: Command }> = [];
  const stats = { requested: 0, committed: 0, failed: {} as Record<string, number> };

  const rowsOf = (characterId: string): FakeLedgerRow[] => {
    let rows = ledger.get(characterId);
    if (!rows) {
      rows = [];
      ledger.set(characterId, rows);
    }
    return rows;
  };

  /** First sight of a character: its current sim view becomes the DB row. */
  const seed = (characterId: string, entity: EntityId): void => {
    if (db.has(characterId)) return;
    const snapshot = inventorySnapshotOf(sim.world, entity) ?? {
      revision: 0,
      currency: 0,
      items: [],
    };
    db.set(characterId, cloneSnapshot(snapshot));
    const rows = rowsOf(characterId);
    for (const item of snapshot.items) {
      rows.push({
        op: 'create',
        instanceId: item.instanceId,
        itemId: item.itemId,
        qtyDelta: item.qty,
        currencyDelta: 0,
        fromSlot: null,
        toSlot: item.slot,
        mutationId: 0,
        reason: 'starter_kit',
        sourceRef: null,
      });
    }
    if (snapshot.currency !== 0) {
      rows.push({
        op: 'currency',
        instanceId: null,
        itemId: null,
        qtyDelta: 0,
        currencyDelta: snapshot.currency,
        fromSlot: null,
        toSlot: null,
        mutationId: 0,
        reason: 'starter_kit',
        sourceRef: null,
      });
    }
  };

  const schedule = (type: string, payload: unknown): void => {
    const tick = sim.clock.tick + 1 + delayTicks;
    const command: Command = { type, actor: null, payload };
    // Enqueued during a step (or between steps): dispatched by the next step.
    if (delayTicks === 0) sim.enqueue(command);
    else due.push({ tick, command });
  };

  const storedChest = (characterId: string, kind: ChestKind) => {
    const owner = kind === 'own' ? characterId : (options.accountOf?.(characterId) ?? characterId);
    const chestId = `${kind}:${owner}`;
    let stored = chests.get(chestId);
    if (!stored) {
      stored = { chest: { chestId, kind, revision: 0, currency: 0, items: [] }, ledger: [] };
      chests.set(chestId, stored);
    }
    return stored;
  };

  const transact = (mutation: InventoryMutation): CommitPayload => {
    const { mutationId, characterId } = mutation;
    const reject = (reason: CommitFailure): CommitPayload => {
      stats.failed[reason] = (stats.failed[reason] ?? 0) + 1;
      return { mutationId, ok: false, reason };
    };
    if (failure !== null) {
      const reason = failure;
      failure = null;
      return reject(reason);
    }
    const current = db.get(characterId);
    if (!current) return reject('not_found');
    if (current.revision !== mutation.expectedRevision) return reject('conflict');
    // M5.1: an invasion reward claims `event:<runId>:<characterId>` like the server's claim key
    // (ADR 0033), so a second commit of the same reward fails with `already_claimed`.
    const lootKey = mutation.loot
      ? `run:${mutation.loot.lootId}`
      : mutation.eventReward
        ? `event:${mutation.eventReward.runId}:${characterId}`
        : // M6: a buy-back claims its entry, so it can be taken back at most once (ADR 0050).
          mutation.shop?.entryId !== undefined
          ? `buyback:${mutation.shop.entryId}`
          : // M6.1: the done row of a completion (primary key character, quest, period; ADR 0051).
            mutation.quest
            ? `quest:${characterId}:${mutation.quest.questId}|${mutation.quest.period}`
            : null;
    if (lootKey !== null && keys.has(lootKey)) return reject('already_claimed');
    const place = mutation.chest && storedChest(characterId, mutation.chest.before.kind);
    if (place && place.chest.chestId !== mutation.chest?.before.chestId) return reject('not_found');
    if (place && place.chest.revision !== mutation.chest?.before.revision) {
      return reject('chest_conflict');
    }
    // V3: the row of a buckle, exactly the next step or nothing.
    const { buckle } = mutation;
    const buckles = buckle ? temperedBuckles(current.buckles, buckle) : current.buckles;
    if (buckles === null) return reject('invalid_state');
    const made = new Map<number, string>();
    const applyOptions = {
      bagSlots: sim.content.balance.inventory.slots,
      maxStackOf: (itemId: string) => maxStackOf(sim.content, itemId),
      newInstanceId: (opIndex: number) => {
        let id = made.get(opIndex);
        if (id === undefined) {
          id = fakeInstanceId(nextInstance++);
          made.set(opIndex, id);
        }
        return id;
      },
    };
    let bag: InventorySnapshot;
    let result: { ledger: LedgerEntry[]; created: Array<{ opIndex: number; instanceId: string }> };
    if (place) {
      const chestSlots = chestPlacesOf(sim.content, place.chest.kind);
      const moved = applyChestOps(current, place.chest, mutation.ops, {
        ...applyOptions,
        chestSlots,
      });
      if (!moved.ok) return reject('invalid_state');
      bag = moved.bag;
      place.chest = cloneChest({ ...place.chest, ...moved.chest });
      result = moved;
    } else {
      const applied = applyInventoryOps(current, mutation.ops, applyOptions);
      if (!applied.ok) return reject('invalid_state');
      bag = applied.snapshot;
      result = applied;
    }
    db.set(characterId, cloneSnapshot({ ...bag, buckles }));
    if (lootKey !== null) {
      keys.add(lootKey);
      keyOrder.push(lootKey);
    }
    const rowOf = (entry: LedgerEntry): FakeLedgerRow => ({
      ...entry,
      mutationId,
      reason: mutation.reason,
      sourceRef: mutation.loot ? lootKey : (mutation.sourceRef ?? null),
    });
    rowsOf(characterId).push(...ledgerOfOwner(result.ledger, 'character').map(rowOf));
    place?.ledger.push(...ledgerOfOwner(result.ledger, 'chest').map(rowOf));
    stats.committed++;
    if (answerLost) {
      answerLost = false;
      return { mutationId, ok: false, reason: 'db_error' };
    }
    return { mutationId, ok: true, revision: bag.revision, created: result.created };
  };

  const unsubscribeLoaded = sim.bus.on('inventory.loaded', ({ entity, characterId }) => {
    if (attached) seed(characterId, entity);
  });
  const unsubscribeRequested = sim.bus.on('inventory.mutation_requested', ({ mutation }) => {
    if (!attached) return;
    stats.requested++;
    seed(mutation.characterId, mutation.entity);
    schedule(INVENTORY_COMMANDS.commit, transact(mutation));
  });
  const unsubscribeRead = sim.bus.on('chest.load_requested', ({ entity, npcId, withBag }) => {
    const characterId = sim.world.get(entity, Player)?.characterId;
    if (!attached || characterId === undefined) return;
    seed(characterId, entity);
    const failed = readFails;
    readFails = false;
    const chestsNow = {
      own: cloneChest(storedChest(characterId, 'own').chest),
      shared: cloneChest(storedChest(characterId, 'shared').chest),
    };
    const snapshot = cloneSnapshot(db.get(characterId) as InventorySnapshot);
    // Like the room: also when the bag turns out to be behind.
    const behind = (inventorySnapshotOf(sim.world, entity)?.revision ?? 0) < snapshot.revision;
    if ((withBag || behind) && !failed) {
      schedule(INVENTORY_COMMANDS.reload, { entity, snapshot });
    }
    const loaded: ChestLoadedPayload = { entity, npcId, chests: failed ? null : chestsNow };
    schedule(CHEST_COMMANDS.loaded, loaded);
  });

  // M6.5: like the room, which replaces a stale view after a `conflict` (ADR 0027), V3: and after a lost answer about a buckle; other scenarios reload
  // themselves.
  const unsubscribeFailed = sim.bus.on('inventory.mutation_failed', ({ mutation, reason }) => {
    const { entity, characterId, chest, buckle } = mutation;
    const stored = db.get(characterId);
    const unsure = reason === 'conflict' ? chest || buckle : reason === 'db_error' && buckle;
    if (!attached || !unsure || !stored) return;
    if (!sim.world.exists(entity)) return;
    schedule(INVENTORY_COMMANDS.reload, { entity, snapshot: cloneSnapshot(stored) });
  });

  const step = sim.step.bind(sim);
  sim.step = (): TickReport => {
    const upcoming = sim.clock.tick + 1;
    for (let i = 0; i < due.length;) {
      const entry = due[i];
      if (entry && entry.tick <= upcoming) {
        sim.enqueue(entry.command);
        due.splice(i, 1);
      } else {
        i++;
      }
    }
    return step();
  };

  return {
    failNext(reason) {
      failure = reason;
    },
    loseNextAnswer() {
      answerLost = true;
    },
    failNextRead() {
      readFails = true;
    },
    chestOf: (characterId, kind) => cloneChest(storedChest(characterId, kind).chest),
    chests: () =>
      [...chests.values()].map(({ chest, ledger: rows }) => ({
        chest: cloneChest(chest),
        ledger: [...rows],
      })),
    setDelayTicks(ticks) {
      delayTicks = Math.max(0, Math.floor(ticks));
    },
    ledgerOf: (characterId) => [...(ledger.get(characterId) ?? [])],
    snapshotOf: (characterId) => {
      const snapshot = db.get(characterId);
      return snapshot ? cloneSnapshot(snapshot) : undefined;
    },
    lootKeys: () => [...keyOrder],
    stats,
    detach() {
      attached = false;
      unsubscribeLoaded();
      unsubscribeRequested();
      unsubscribeRead();
      unsubscribeFailed();
      sim.step = step;
    },
  };
}
