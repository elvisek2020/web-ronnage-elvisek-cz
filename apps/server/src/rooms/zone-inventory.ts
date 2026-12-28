/**
 * M5 zone room adapter for loot, inventory and equipment (docs/milestones/M5.md §6.3–§6.5,
 * ADR 0027, ADR 0028). The room calls `loadJoinInventory` in onAuth and `drain` on disposal;
 * `features/inventory/feature.ts` puts the rest behind its host (docs/modules/host.md): `subscribe`
 * once (after the room's own sim subscriptions), `sendFull` after `self` on takeover and
 * reconnection, `handleTickReport` / `afterStep` after every sim step.
 *
 * The database decides first, the sim applies second: `inventory.mutation_requested` → ONE
 * InventoryService transaction (`repository.apply`, never awaited inside the tick) → the system
 * command `inventory.commit`. Transactions of one character run strictly one after another (a
 * promise chain per character; the sim allows one pending mutation per character anyway). Nothing
 * is sent to the client before the commit applied in the sim.
 */
import { randomUUID } from 'node:crypto';
import type { ContentBundle } from '@ronnage/content-schema';
import {
  INVENTORY_REJECT_REASONS,
  type InventoryAction,
  type InventoryDeltaMessage,
  type InventoryItemView,
  type InventoryMessage,
  type InventoryRejectReason,
  LOOT_REJECT_REASONS,
  type LootRejectReason,
  lootKey,
  type LootRejectedMessage,
  type ServerMessages,
  SIT_STAND_FIRST_I18N_KEY,
} from '@ronnage/protocol';
import {
  compareSlotKeys,
  type InventorySnapshot,
  planStarterKit,
  type InventoryOp,
} from '@ronnage/shared';
import {
  type Command,
  type CommitPayload,
  type EntityId,
  findPlayerEntity,
  type GrantPayload,
  INVENTORY_COMMANDS,
  type InventoryMutation,
  inventoryOf,
  inventorySnapshotOf,
  LOOT_COMMANDS,
  LOOT_ERRORS,
  PendingMutation,
  type ReloadPayload,
  type SimEvents,
  type Simulation,
  type TickReport,
  useCooldownLeftMs,
} from '@ronnage/sim';
import { freeRowsOf, LedgerBudget } from '../inventory/ledger-budget';
import type { InventoryApplyResult, InventoryRepository, LedgerReason } from '../inventory/types';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';
import { LootState, type PlayerState, type ZoneState } from './zone-state';

/** Most time `drain` waits for in-flight transactions on disposal (M5.md §6.3 item 9). */
export const INVENTORY_DRAIN_TIMEOUT_MS = 5000;

/** Sends typed server messages (a Colyseus client). */
export interface InventoryClient {
  send<T extends keyof ServerMessages>(type: T, message: ServerMessages[T]): void;
}

/** The binding that currently controls an entity, as the inventory adapter needs it. */
export interface InventoryOwner {
  readonly client: InventoryClient;
  readonly record: { readonly id: string };
}

export interface ZoneInventoryDeps {
  readonly zoneId: string;
  readonly content: ContentBundle;
  readonly repository: InventoryRepository;
  readonly metrics: ServerMetrics;
  readonly log: Logger;
  readonly sim: Simulation;
  readonly state: ZoneState;
  /** Wall clock (epoch ms). */
  readonly now: () => number;
}

/** The narrow room surface `ZoneInventory` uses. */
export interface ZoneInventoryHost {
  /** The current (non-lingering, not replaced) binding of a player entity (room `currentBindingOf`). */
  ownerOf(entity: EntityId): InventoryOwner | undefined;
  /** M4.19: also of a bot that already left the zone. */
  isBotCharacter(characterId: string): boolean;
  /** Account of the player who controls the entity; undefined = nobody any more. */
  accountOf(entity: EntityId): string | undefined;
  /** G1: the account plays as a guest. */
  isGuest(accountId: string): boolean;
}

/** Outcome of a GM grant (`/gm give`, M5.md §6.6) once the sim and the DB decided. */
export type GrantOutcome = { ok: true } | { ok: false; reason: string };

/** Player inventory commands → the protocol action of their `inventory_rejected`. */
const INVENTORY_COMMAND_ACTIONS: ReadonlyMap<string, InventoryAction> = new Map([
  [INVENTORY_COMMANDS.equip, 'equip'],
  [INVENTORY_COMMANDS.unequip, 'unequip'],
  [INVENTORY_COMMANDS.move, 'move'],
  [INVENTORY_COMMANDS.destroy, 'destroy'],
  [INVENTORY_COMMANDS.use, 'use'],
]);

const LOOT_COMMAND_TYPES: ReadonlySet<string> = new Set([
  LOOT_COMMANDS.pickup,
  LOOT_COMMANDS.pickupNearest,
]);

/** Sim reasons a client cannot act on: the message was not valid for its character. */
const INVALID_REASONS: ReadonlySet<string> = new Set([
  'forbidden',
  'invalid_payload',
  'invalid_actor',
]);

/** Sim reason of a refused inventory command → protocol `InventoryRejectReason`. */
export function inventoryRejectReasonOf(simReason: string): InventoryRejectReason {
  if (INVALID_REASONS.has(simReason)) return 'invalid';
  if (Object.hasOwn(INVENTORY_REJECT_REASONS, simReason)) {
    return simReason as InventoryRejectReason;
  }
  return 'failed';
}

/** Sim reason of a refused / failed pickup → protocol `LootRejectReason`. */
export function lootRejectReasonOf(simReason: string): LootRejectReason {
  if (INVALID_REASONS.has(simReason)) return 'invalid';
  // M4.9: a seated picker out of `pickup_range_m` (it would need an approach path).
  if (simReason === LOOT_ERRORS.held) return 'out_of_range';
  if (Object.hasOwn(LOOT_REJECT_REASONS, simReason)) return simReason as LootRejectReason;
  return 'failed';
}

/**
 * Sim reason of a refused pickup → the whole `loot_rejected` message. M4.9 (docs/milestones/M4.9.md
 * §3, §6.1): `LOOT_ERRORS.held` ("stand up first") travels as `out_of_range` with `i18nKey`
 * `SIT_STAND_FIRST_I18N_KEY` (no protocol bump; before M4.9 an unknown reason became `failed`).
 */
export function lootRejectedMessage(lootId: number | null, simReason: string): LootRejectedMessage {
  const reason = lootRejectReasonOf(simReason);
  const i18nKey =
    simReason === LOOT_ERRORS.held ? SIT_STAND_FIRST_I18N_KEY : LOOT_REJECT_REASONS[reason].i18nKey;
  return { lootId, reason, i18nKey };
}

/** Mutation reasons a player action has (the rest: loot, gm_grant, starter_kit). */
const PLAYER_ACTIONS: ReadonlySet<string> = new Set(['equip', 'unequip', 'move', 'destroy', 'use']);

/** Items as the wire carries them: copied, sorted by slot. */
function itemViewsOf(items: InventorySnapshot['items']): InventoryItemView[] {
  return [...items]
    .sort((a, b) => compareSlotKeys(a.slot, b.slot))
    .map(({ slot, instanceId, itemId, qty }) => ({ slot, instanceId, itemId, qty }));
}

/** Sum of the `currency` ops of a mutation (positive = gained). */
function currencyDeltaOf(ops: readonly InventoryOp[]): number {
  let delta = 0;
  for (const op of ops) if (op.op === 'currency') delta += op.delta;
  return delta;
}

/**
 * The inventory of a joining character (M5.md §6.3 item 1): the class starter kit is granted by
 * the repository when the character never got it. Null = the character does not exist; throws on
 * a database error (the caller answers 4500).
 */
export function loadJoinInventory(
  repository: InventoryRepository,
  content: Pick<ContentBundle, 'classes' | 'items' | 'balance'>,
  character: { readonly id: string; readonly classId: string },
): Promise<InventorySnapshot | null> {
  const { classId } = character;
  const cls = Object.hasOwn(content.classes, classId) ? content.classes[classId] : undefined;
  const { slots, max_stack: maxStack } = content.balance.inventory;
  const kit = planStarterKit(cls?.starting_items ?? [], content.items, classId, {
    bagSlots: slots,
    maxStack,
  });
  return repository.load(character.id, kit);
}

/** A queued `inventory.reload` waiting for its TickReport outcome. */
interface PendingReload {
  readonly entity: EntityId;
  readonly characterId: string;
}

/** A queued `inventory.grant` waiting for its TickReport outcome. */
interface PendingGrant {
  readonly sourceRef: string;
  readonly resolve: (outcome: GrantOutcome) => void;
}

export class ZoneInventory {
  /**
   * Unique per room instance (ADR 0028): the DB loot key is `<roomInstanceId>:<drop entity id>`,
   * so entity ids reused by a later room (restart) never collide in `loot_claim`.
   */
  readonly roomInstanceId = randomUUID();
  /** Latest transaction (or reload load) per character; settles, never rejects. */
  private readonly chains = new Map<string, Promise<void>>();
  /** Queued reload commands by identity. */
  private readonly reloads = new Map<Command, PendingReload>();
  /** Characters whose reload is queued or loading (one at a time). */
  private readonly reloading = new Set<string>();
  /** Entities whose reload was refused with `busy`: retried once no mutation of theirs is pending any more. */
  private readonly reloadAfterMutation = new Map<EntityId, string>();
  /**
   * Latest revision the DB committed per character (review correctness-1): a character that left
   * and joined again at once may spawn with a snapshot loaded before an earlier session's queued
   * transaction committed; the spawn compares against it and reloads when it is behind.
   */
  private readonly committedRevisions = new Map<string, number>();
  /** Queued GM grant commands by identity. */
  private readonly grants = new Map<Command, PendingGrant>();
  /** Accepted GM grants waiting for the commit of the mutation carrying their `sourceRef`. */
  private readonly grantsByRef = new Map<string, (outcome: GrantOutcome) => void>();
  /** Rows of putting on and taking off, by account: stays when the character leaves, so leaving gives nobody a fresh one. */
  private readonly ledgerBudget: LedgerBudget;
  /** G1: guests have a smaller one, and it pays for their chests, too. */
  private readonly guestBudget: LedgerBudget;
  private disposed = false;

  constructor(
    private readonly deps: ZoneInventoryDeps,
    private readonly host: ZoneInventoryHost,
  ) {
    this.ledgerBudget = new LedgerBudget(deps.now);
    const ledger = deps.content.guests?.ledger;
    this.guestBudget = new LedgerBudget(
      deps.now,
      ledger && { burst: ledger.burst, perSecond: ledger.per_s },
    );
  }

  /** Subscribes to the sim events (call after the room's own `presence.player_entered` handler). */
  subscribe(): void {
    const { bus } = this.deps.sim;
    const on = <K extends keyof SimEvents>(type: K, handler: (event: SimEvents[K]) => void) =>
      bus.on(type, (event) => this.guard(type, () => handler(event)));
    on('presence.player_entered', (event) => this.onPlayerEntered(event));
    on('inventory.mutation_requested', (event) => this.onMutationRequested(event.mutation));
    on('inventory.committed', (event) => this.onCommitted(event));
    on('inventory.mutation_failed', (event) => this.onMutationFailed(event));
    on('inventory.reloaded', (event) => this.onReloaded(event));
    // M4.10 (review correctness-1): a deferred player intent refused when it ran.
    on('inventory.intent_rejected', (event) => this.onIntentRejected(event));
    on('inventory.equipment_changed', (event) => this.onEquipmentChanged(event));
    on('loot.dropped', (event) => this.onLootDropped(event));
    on('loot.unprotected', (event) => this.onLootUnprotected(event));
    on('loot.owner_changed', (event) => this.onLootOwnerChanged(event));
    on('loot.removed', (event) => this.onLootRemoved(event));
    on('loot.pickup_failed', (event) => this.onPickupFailed(event));
    // M4.10 (ADR 0035): expiry warning flag and the pickup mode metric.
    on('loot.expiring', (event) => this.onLootExpiring(event));
    on('loot.picked_up', (event) => this.onLootPickedUp(event));
    on('spawn.mob_spawned', (event) => this.onMobSpawned(event));
  }

  /** Resolves once every in-flight transaction of the character settled (join, M5.md §6.3). */
  idle(characterId: string): Promise<void> {
    return this.chains.get(characterId) ?? Promise.resolve();
  }

  /**
   * Waits for all in-flight transactions, at most `timeoutMs` (disposal: a commit already in the
   * DB is never lost, only the in-memory application may be).
   */
  async drain(timeoutMs = INVENTORY_DRAIN_TIMEOUT_MS): Promise<void> {
    const pending = [...this.chains.values()];
    if (pending.length > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), timeoutMs);
      });
      const outcome = await Promise.race([Promise.allSettled(pending), timeout]);
      clearTimeout(timer);
      if (outcome === 'timeout') {
        this.deps.log.warn({ pending: this.chains.size }, 'inventory drain timed out');
      }
    }
  }

  /** Room disposal: answers waiting GM grants and drops the zone gauge. */
  dispose(): void {
    this.disposed = true;
    for (const { resolve } of this.grants.values()) resolve({ ok: false, reason: 'shutdown' });
    for (const resolve of this.grantsByRef.values()) resolve({ ok: false, reason: 'shutdown' });
    this.grants.clear();
    this.grantsByRef.clear();
    this.deps.metrics.lootOnGround.remove({ zone: this.deps.zoneId });
  }

  /** The full `inventory` of a player to its current client (after `self`; no-op without a view). */
  sendFull(owner: InventoryOwner, entity: EntityId | null): void {
    if (entity === null) return;
    const snapshot = inventorySnapshotOf(this.deps.sim.world, entity);
    if (snapshot) owner.client.send('inventory', this.inventoryMessageOf(snapshot));
  }

  /** After every sim step: gauge of the drops on the ground. */
  afterStep(): void {
    this.deps.metrics.lootOnGround.set({ zone: this.deps.zoneId }, this.deps.state.loot.size);
  }

  /** Whether `/gm give` may grant this id (an item or the currency, M5.md §6.6). */
  isGrantable(itemId: string): boolean {
    const { content } = this.deps;
    return Object.hasOwn(content.items, itemId) || itemId === content.balance.currency.id;
  }

  /**
   * GM grant (M5.md §6.6): queues `inventory.grant`; resolves after the sim refused it, or after
   * the DB committed (ok) or refused (failed) the mutation it requested.
   */
  grant(entity: EntityId, itemId: string, qty: number, sourceRef: string): Promise<GrantOutcome> {
    if (this.disposed) return Promise.resolve({ ok: false, reason: 'shutdown' });
    return new Promise((resolve) => {
      const command: Command<GrantPayload> = {
        type: INVENTORY_COMMANDS.grant,
        actor: null,
        payload: { entity, itemId, qty, sourceRef },
      };
      this.grants.set(command, { sourceRef, resolve });
      this.deps.sim.enqueue(command);
    });
  }

  /**
   * Refused player commands of the last tick → `inventory_rejected` / `loot_rejected` (M5.md
   * §6.3 item 3); outcomes of the adapter's own system commands (reload, grant, commit).
   */
  handleTickReport(report: TickReport): void {
    for (const { command, result } of report.commands) {
      if (command.type === INVENTORY_COMMANDS.reload) {
        this.onReloadOutcome(command, result.ok ? null : result.reason);
        continue;
      }
      if (command.type === INVENTORY_COMMANDS.grant) {
        this.onGrantOutcome(command, result.ok ? null : result.reason);
        continue;
      }
      if (result.ok) continue;
      if (command.type === INVENTORY_COMMANDS.commit) {
        this.deps.log.debug(
          { payload: command.payload, reason: result.reason },
          'inventory commit ignored',
        );
        continue;
      }
      if (command.actor === null) continue;
      const action = INVENTORY_COMMAND_ACTIONS.get(command.type);
      if (action) {
        this.rejectInventory(command, action, result.reason);
      } else if (LOOT_COMMAND_TYPES.has(command.type)) {
        const payload = command.payload as { lootId?: unknown };
        const lootId = typeof payload.lootId === 'number' ? payload.lootId : null;
        this.rejectLoot(command.actor, lootId, result.reason);
      }
    }
  }

  // --- join, full inventory, weapons ------------------------------------------------------------

  private onPlayerEntered(event: SimEvents['presence.player_entered']): void {
    const { entity } = event;
    // `inventory` subscribed before the room: its view exists; the spawn snapshot is the fallback.
    const snapshot = inventorySnapshotOf(this.deps.sim.world, entity) ?? event.inventory;
    const player = this.playerStateOf(entity);
    if (player && snapshot) {
      player.weapon = this.equippedIn(snapshot, 'equip:right_hand');
      player.offhand = this.equippedIn(snapshot, 'equip:left_hand');
    }
    const owner = this.host.ownerOf(entity);
    if (owner && snapshot) owner.client.send('inventory', this.inventoryMessageOf(snapshot));
    // A transaction of an earlier session may have committed after the join loaded the snapshot
    // (leave + immediate rejoin): resync from the DB. One still in flight is caught by
    // `resyncCurrent` when its commit arrives for the despawned entity.
    const characterId = inventoryOf(this.deps.sim.world, entity)?.characterId;
    if (characterId === undefined || !snapshot) return;
    const committed = this.committedRevisions.get(characterId);
    this.committedRevisions.delete(characterId);
    if (committed !== undefined && committed > snapshot.revision) this.reload(entity, characterId);
  }

  /**
   * A commit or failure arrived for an entity that no longer exists (left the zone): when the
   * character is back under a new entity whose view is older than the DB, reload that entity.
   */
  private resyncCurrent(gone: EntityId, characterId: string, revision: number | undefined): void {
    if (revision === undefined) return;
    const { world } = this.deps.sim;
    const current = findPlayerEntity(world, characterId);
    if (current === undefined || current === gone) return;
    const inventory = inventoryOf(world, current);
    if (inventory && inventory.revision < revision) this.reload(current, characterId);
  }

  private equippedIn(snapshot: Pick<InventorySnapshot, 'items'>, slot: string): string {
    return snapshot.items.find((item) => item.slot === slot)?.itemId ?? '';
  }

  private onEquipmentChanged(event: SimEvents['inventory.equipment_changed']): void {
    const player = this.playerStateOf(event.entity);
    if (!player) return;
    if (event.slot === 'right_hand') player.weapon = event.itemId ?? '';
    else if (event.slot === 'left_hand') player.offhand = event.itemId ?? '';
  }

  private playerStateOf(entity: EntityId): PlayerState | undefined {
    return this.deps.state.players.get(String(entity));
  }

  private inventoryMessageOf(snapshot: InventorySnapshot): InventoryMessage {
    return {
      revision: snapshot.revision,
      bagSlots: this.deps.content.balance.inventory.slots,
      currency: snapshot.currency,
      items: itemViewsOf(snapshot.items),
    };
  }

  // --- transactions -----------------------------------------------------------------------------

  /** Appends a task to the character's chain (strict order per character, never rejects). */
  private chain(characterId: string, task: () => Promise<void>): void {
    const previous = this.chains.get(characterId) ?? Promise.resolve();
    const next = previous.then(task).catch((err: unknown) => {
      this.deps.log.error(
        { err: loggableError(err), characterId },
        'inventory task failed unexpectedly',
      );
    });
    this.chains.set(characterId, next);
    void next.finally(() => {
      if (this.chains.get(characterId) === next) this.chains.delete(characterId);
    });
  }

  /**
   * M6.1: whether a transaction, a reload or an exclusive task of the character is queued or running
   * (a counter write of the quest log then waits for a later flush).
   */
  isBusy(characterId: string): boolean {
    return this.chains.has(characterId);
  }

  /**
   * M6 (used by the quest log of M6.1): runs `task` after every queued transaction of the character
   * and before any later one, and settles with its outcome. Never call it from inside another task of
   * the same character (it would wait for itself).
   */
  runExclusive<T>(characterId: string, task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.chain(characterId, async () => {
        try {
          resolve(await task());
        } catch (err) {
          // The caller handles it; the chain goes on.
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
    });
  }

  private onMutationRequested(mutation: InventoryMutation): void {
    const { characterId, entity } = mutation;
    const accountId = this.host.accountOf(entity);
    const isGuest = accountId !== undefined && this.host.isGuest(accountId);
    const rows = freeRowsOf(mutation);
    const hasRows = isGuest
      ? this.guestBudget.take(accountId, rows + (mutation.chest?.rows ?? 0))
      : this.ledgerBudget.take(accountId ?? characterId, rows);
    this.chain(characterId, async () => {
      const result: InventoryApplyResult = hasRows
        ? await this.apply(mutation, isGuest)
        : { ok: false, reason: 'too_fast' };
      const payload: CommitPayload = result.ok
        ? {
            mutationId: mutation.mutationId,
            ok: true,
            revision: result.revision,
            created: result.created.map(({ opIndex, instanceId }) => ({ opIndex, instanceId })),
          }
        : { mutationId: mutation.mutationId, ok: false, reason: result.reason };
      const commit: Command<CommitPayload> = {
        type: INVENTORY_COMMANDS.commit,
        actor: null,
        payload,
      };
      this.deps.sim.enqueue(commit);
    });
  }

  /**
   * M5.1 (docs/milestones/M5.1.md §7.3): the `loot_claim` key of an event reward,
   * `event:<roomInstanceId>:<runId>:<characterId>` (run ids restart with every room instance).
   */
  eventRewardKey(mutation: Pick<InventoryMutation, 'characterId' | 'eventReward'>): string {
    return `event:${this.roomInstanceId}:${mutation.eventReward?.runId ?? 0}:${mutation.characterId}`;
  }

  /**
   * M6 (ADR 0050, docs/milestones/M6.md §9.3): the `loot_claim` key of a buy-back entry,
   * `buyback:<roomInstanceId>:<entryId>` (entry ids restart with every room instance), so one entry
   * is taken back at most once even when a second request overtakes the first commit.
   */
  buybackKey(entryId: string): string {
    return `buyback:${this.roomInstanceId}:${entryId}`;
  }

  /** One InventoryService transaction with metrics; a throwing repository counts as `db_error`. */
  private async apply(
    mutation: InventoryMutation,
    isGuest: boolean,
  ): Promise<InventoryApplyResult> {
    const { metrics, repository, log } = this.deps;
    const reason: LedgerReason = mutation.reason;
    const started = performance.now();
    let result: InventoryApplyResult;
    try {
      result = await repository.apply({
        characterId: mutation.characterId,
        reason,
        expectedRevision: mutation.expectedRevision,
        ops: mutation.ops,
        ...(mutation.loot ? { lootKey: `${this.roomInstanceId}:${mutation.loot.lootId}` } : {}),
        // M5.1 (ADR 0033 §8): an event reward claims its own key, so it commits at most once per
        // character and run (a second attempt answers `already_claimed`).
        ...(mutation.eventReward ? { lootKey: this.eventRewardKey(mutation) } : {}),
        ...(mutation.shop?.entryId !== undefined
          ? { lootKey: this.buybackKey(mutation.shop.entryId) }
          : {}),
        ...(mutation.sourceRef !== undefined ? { sourceRef: mutation.sourceRef } : {}),
        // M6.1 (ADR 0051): the done row of a hand-in is its claim.
        ...(mutation.quest ? { quest: mutation.quest } : {}),
        // R3: the answer this candle is for.
        ...(mutation.answer !== undefined ? { answer: mutation.answer } : {}),
        // V3 (ADR 0097): the step of a buckle that gold and grains pay.
        ...(mutation.buckle ? { buckle: mutation.buckle } : {}),
        // M6.5 (ADR 0083): the one chest that takes part.
        ...(mutation.chest
          ? {
              chest: {
                chestId: mutation.chest.before.chestId,
                expectedRevision: mutation.chest.before.revision,
              },
            }
          : {}),
      });
    } catch (err) {
      log.error(
        { err: loggableError(err), characterId: mutation.characterId, reason },
        'inventory transaction threw',
      );
      result = { ok: false, reason: 'db_error' };
    }
    metrics.inventoryTxDuration.observe({ reason }, performance.now() - started);
    metrics.inventoryTx.inc({ reason, result: result.ok ? 'ok' : result.reason });
    if (result.ok) {
      const known = this.committedRevisions.get(mutation.characterId) ?? -1;
      if (result.revision > known)
        this.committedRevisions.set(mutation.characterId, result.revision);
      // M4.19: money of the server's bots is no economy of players, G1: nor that of guests. M6.5: with a chest it only changes its place.
      const uncounted =
        mutation.chest !== undefined || isGuest || this.host.isBotCharacter(mutation.characterId);
      const delta = uncounted ? 0 : currencyDeltaOf(mutation.ops);
      if (delta > 0) metrics.currencyFlow.inc({ direction: 'in', reason }, delta);
      else if (delta < 0) metrics.currencyFlow.inc({ direction: 'out', reason }, -delta);
    } else if (result.reason !== 'already_claimed' && result.reason !== 'chest_conflict') {
      // Neither is a fault: somebody else was faster.
      log.warn(
        { characterId: mutation.characterId, reason, failure: result.reason },
        'inventory transaction refused',
      );
    }
    return result;
  }

  private onCommitted(event: SimEvents['inventory.committed']): void {
    const { mutation, entity, applied } = event;
    this.settleGrant(mutation, { ok: true });
    if (!applied) {
      // Revision mismatch or local apply failure while the entity is still here: resync from the DB.
      if (inventoryOf(this.deps.sim.world, entity)) this.reload(entity, mutation.characterId);
      else this.resyncCurrent(entity, mutation.characterId, event.revision);
      return;
    }
    this.retryReload(entity);
    const owner = this.host.ownerOf(entity);
    if (!owner) return;
    const items = inventoryOf(this.deps.sim.world, entity)?.items ?? {};
    const upserted: InventoryItemView[] = [];
    const removed: string[] = [];
    for (const slot of [...event.changed].sort(compareSlotKeys)) {
      const item = Object.hasOwn(items, slot) ? items[slot] : undefined;
      if (item) {
        const { instanceId, itemId, qty } = item;
        upserted.push({ slot, instanceId, itemId, qty });
      } else {
        removed.push(slot);
      }
    }
    const message: InventoryDeltaMessage = {
      revision: event.revision,
      reason: mutation.reason,
      upserted,
      removed,
    };
    if (mutation.ops.some((op) => op.op === 'currency')) message.currency = event.currency;
    if (mutation.gained && mutation.gained.length > 0) {
      message.gained = mutation.gained.map(({ itemId, qty }) => ({ itemId, qty }));
    }
    owner.client.send('inventory_delta', message);
  }

  private onMutationFailed(event: SimEvents['inventory.mutation_failed']): void {
    const { mutation, reason } = event;
    this.settleGrant(mutation, { ok: false, reason });
    const { entity } = mutation;
    if (!inventoryOf(this.deps.sim.world, entity)) {
      // Nothing changed in the DB, but an earlier transaction of the old session may have.
      const { characterId } = mutation;
      this.retryReload(entity);
      this.resyncCurrent(entity, characterId, this.committedRevisions.get(characterId));
    } else if (reason === 'conflict' || (reason === 'db_error' && !mutation.chest)) {
      // A transaction without an answer may be in the DB (M6.1, ADR 0051). Of a chest, features/chest reads both in its own order.
      this.reload(entity, mutation.characterId);
    } else {
      this.retryReload(entity);
    }
    // Loot failures reach the picker as `loot.pickup_failed`, GM grants as `gm_result`, chests as `chest_rejected` (and what
    // else a lost answer of theirs needs is asked for by the module: features/chest).
    // R3: a candle has its own refusal (`branch_rejected`), V3: a buckle too (`buckle_rejected`).
    if (!PLAYER_ACTIONS.has(mutation.reason) || mutation.answer !== undefined) return;
    const owner = this.host.ownerOf(entity);
    if (!owner) return;
    const told = reason === 'too_fast' ? reason : 'failed';
    this.deps.metrics.inventoryRejected.inc({ action: mutation.reason, reason: told });
    owner.client.send('inventory_rejected', {
      action: mutation.reason as InventoryAction,
      reason: told,
      i18nKey: INVENTORY_REJECT_REASONS[told].i18nKey,
    });
  }

  // --- reload (M5.md §6.3 item 6) ---------------------------------------------------------------

  /** Loads the DB snapshot (after in-flight transactions) and queues `inventory.reload`. */
  private reload(entity: EntityId, characterId: string): void {
    if (this.reloading.has(characterId) || this.disposed) return;
    this.reloading.add(characterId);
    this.deps.log.warn({ characterId, entity }, 'inventory view out of sync: reloading');
    this.chain(characterId, async () => {
      let snapshot: InventorySnapshot | null = null;
      try {
        snapshot = await this.deps.repository.load(characterId, []);
      } catch (err) {
        this.deps.log.error({ err: loggableError(err), characterId }, 'inventory reload failed');
      }
      if (!snapshot) {
        this.reloading.delete(characterId);
        // Again with the next autosave, or once a later change of the bag ended.
        this.reloadAfterMutation.set(entity, characterId);
        return;
      }
      const command: Command<ReloadPayload> = {
        type: INVENTORY_COMMANDS.reload,
        actor: null,
        payload: {
          entity,
          snapshot: {
            revision: snapshot.revision,
            currency: snapshot.currency,
            items: snapshot.items.map((item) => ({ ...item })),
            ...(snapshot.buckles && { buckles: snapshot.buckles }),
          },
        },
      };
      this.reloads.set(command, { entity, characterId });
      this.deps.sim.enqueue(command);
    });
  }

  private onReloadOutcome(command: Command, reason: string | null): void {
    const pending = this.reloads.get(command);
    if (!pending) return;
    this.reloads.delete(command);
    this.reloading.delete(pending.characterId);
    if (reason === 'busy') {
      // A mutation is pending again: reload once it ends (committed or failed). V3: it may have ended in this very step, and
      // its own conflict asked for nothing while this reload was still under way; then nobody else would ever ask.
      this.reloadAfterMutation.set(pending.entity, pending.characterId);
      if (!this.deps.sim.world.has(pending.entity, PendingMutation))
        this.retryReload(pending.entity);
    } else if (reason !== null) {
      this.deps.log.info({ ...pending, reason }, 'inventory reload refused');
    }
  }

  /** Bags that could not be read. One with a change under way is read when that ends. */
  autosave(): void {
    for (const entity of [...this.reloadAfterMutation.keys()])
      if (!this.deps.sim.world.has(entity, PendingMutation)) this.retryReload(entity);
  }

  private retryReload(entity: EntityId): void {
    const characterId = this.reloadAfterMutation.get(entity);
    if (characterId === undefined) return;
    this.reloadAfterMutation.delete(entity);
    if (inventoryOf(this.deps.sim.world, entity)) this.reload(entity, characterId);
  }

  private onReloaded(event: SimEvents['inventory.reloaded']): void {
    const owner = this.host.ownerOf(event.entity);
    if (owner) this.sendFull(owner, event.entity);
  }

  // --- GM grants ----------------------------------------------------------------------------------

  private onGrantOutcome(command: Command, reason: string | null): void {
    const pending = this.grants.get(command);
    if (!pending) return;
    this.grants.delete(command);
    if (reason !== null) pending.resolve({ ok: false, reason });
    else this.grantsByRef.set(pending.sourceRef, pending.resolve);
  }

  private settleGrant(mutation: InventoryMutation, outcome: GrantOutcome): void {
    if (mutation.reason !== 'gm_grant' || mutation.sourceRef === undefined) return;
    const resolve = this.grantsByRef.get(mutation.sourceRef);
    if (!resolve) return;
    this.grantsByRef.delete(mutation.sourceRef);
    resolve(outcome);
  }

  // --- rejections ---------------------------------------------------------------------------------

  private rejectInventory(command: Command, action: InventoryAction, simReason: string): void {
    const actor = command.actor;
    if (actor === null) return;
    const reason = inventoryRejectReasonOf(simReason);
    this.deps.metrics.inventoryRejected.inc({ action, reason });
    const owner = this.host.ownerOf(actor);
    if (!owner) return;
    const message: ServerMessages['inventory_rejected'] = {
      action,
      reason,
      i18nKey: INVENTORY_REJECT_REASONS[reason].i18nKey,
    };
    const params = this.rejectParamsOf(actor, reason, command.payload);
    if (params) message.params = params;
    owner.client.send('inventory_rejected', message);
  }

  /** `level_too_low` → `{level}` (the item's `req_level`), `cooldown` → `{seconds}`. */
  private rejectParamsOf(
    actor: EntityId,
    reason: InventoryRejectReason,
    payload: unknown,
  ): Record<string, number> | undefined {
    const { sim, content } = this.deps;
    if (reason === 'cooldown') {
      const seconds = Math.max(1, Math.ceil(useCooldownLeftMs(sim, actor) / 1000));
      return { seconds };
    }
    if (reason !== 'level_too_low') return undefined;
    const instanceId = (payload as { instanceId?: unknown } | null)?.instanceId;
    const items = inventoryOf(sim.world, actor)?.items ?? {};
    const held = Object.values(items).find((item) => item.instanceId === instanceId);
    const item =
      held && Object.hasOwn(content.items, held.itemId) ? content.items[held.itemId] : undefined;
    return item ? { level: item.req_level } : undefined;
  }

  /**
   * `loot_rejected` to the picker. M4.10: `auto` = the refusal comes from the automatic pickup
   * (the sim emits it at most once per drop and character); the client shows a quiet line.
   */
  private rejectLoot(
    picker: EntityId,
    lootId: number | null,
    simReason: string,
    auto = false,
  ): void {
    const message = lootRejectedMessage(lootId, simReason);
    this.deps.metrics.lootRejected.inc({ reason: message.reason });
    if (simReason === LOOT_ERRORS.held) {
      this.deps.metrics.standFirstRefusals.inc({ intent: 'pickup' });
    }
    this.host
      .ownerOf(picker)
      ?.client.send('loot_rejected', auto ? { ...message, auto: true as const } : message);
  }

  // --- ground loot (state.loot) -------------------------------------------------------------------

  private onLootDropped(event: SimEvents['loot.dropped']): void {
    const { content, metrics, state } = this.deps;
    const { entity, itemId, qty, x, z, ownerEntity, isProtected } = event;
    const currency = itemId === content.balance.currency.id;
    const item = Object.hasOwn(content.items, itemId) ? content.items[itemId] : undefined;
    if (!currency && !item) {
      this.deps.log.error({ entity, itemId }, 'loot dropped with an unknown item');
      return;
    }
    const nameKey = currency ? content.balance.currency.name_key : (item?.name_key ?? itemId);
    const rarity = currency ? 'common' : (item?.rarity ?? 'common');
    // Invisible to every client until AOI adds it to their views (same tick, post_update).
    state.loot.set(
      lootKey(entity),
      new LootState({
        id: entity,
        itemId,
        nameKey,
        rarity,
        qty,
        x,
        z,
        ownerId: ownerEntity ?? 0,
        isProtected,
        expiring: false,
      }),
    );
    metrics.lootDropped.inc({ kind: currency ? 'currency' : 'item', rarity });
  }

  private onLootUnprotected(event: SimEvents['loot.unprotected']): void {
    const loot = this.deps.state.loot.get(lootKey(event.entity));
    if (!loot) return;
    loot.ownerId = 0;
    loot.isProtected = false;
  }

  private onLootOwnerChanged(event: SimEvents['loot.owner_changed']): void {
    const loot = this.deps.state.loot.get(lootKey(event.entity));
    if (loot?.isProtected) loot.ownerId = event.ownerEntity ?? 0;
  }

  private onLootRemoved(event: SimEvents['loot.removed']): void {
    // Deleting the entry removes it from every client's view.
    if (this.deps.state.loot.delete(lootKey(event.entity))) {
      this.deps.metrics.lootRemoved.inc({ reason: event.reason });
    }
  }

  /**
   * M4.10 (ADR 0035 §7): a player command deferred behind an automatic loot claim ran after it and
   * was refused → the same `inventory_rejected` a refusal of the tick report would give.
   */
  private onIntentRejected(event: SimEvents['inventory.intent_rejected']): void {
    const action = INVENTORY_COMMAND_ACTIONS.get(event.type);
    if (!action) return;
    this.rejectInventory(
      { type: event.type, actor: event.entity, payload: event.payload },
      action,
      event.reason,
    );
  }

  private onPickupFailed(event: SimEvents['loot.pickup_failed']): void {
    this.rejectLoot(event.entity, event.lootId, event.reason, event.auto === true);
  }

  /** M4.10 (ADR 0035 §4): the drop's last `expiry_warning_s` seconds (one patch per drop). */
  private onLootExpiring(event: SimEvents['loot.expiring']): void {
    const loot = this.deps.state.loot.get(lootKey(event.entity));
    if (loot) loot.expiring = true;
  }

  /** M4.10: `ronnage_loot_pickups_total{mode}` per committed pickup. */
  private onLootPickedUp(event: SimEvents['loot.picked_up']): void {
    this.deps.metrics.lootPickups.inc({ mode: event.auto === true ? 'auto' : 'manual' });
  }

  private onMobSpawned(event: SimEvents['spawn.mob_spawned']): void {
    const { mobs } = this.deps.content;
    const template = Object.hasOwn(mobs, event.templateId) ? mobs[event.templateId] : undefined;
    if (template?.rank === 'rare') this.deps.metrics.rareSpawns.inc();
  }

  /** Sim event handlers must never throw into `sim.step()`. */
  private guard(label: string, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      this.deps.log.error({ err: loggableError(err), event: label }, 'inventory handler failed');
    }
  }
}
