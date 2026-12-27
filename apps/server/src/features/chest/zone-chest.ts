/**
 * Chests of the keepers (M6.5, ADR 0083, docs/modules/chest.md): the room adapter of the sim module `chest`. The four client
 * messages are sim commands (feature.ts); this adapter
 *
 * - reads the chests for `chest.load_requested` in the queue of the character's transactions and ALWAYS answers `chest.loaded`.
 *   `withBag` (after a lost answer) puts `inventory.reload` in front of it, so the full `inventory` is out before `chest_open`;
 * - turns `chest.opened`, `chest.changed` and `chest.rejected` into the messages of the owner. They wait for the end of the step:
 *   the module hears of a commit before the inventory does, and `chest_delta` has to follow its `inventory_delta`.
 *
 * No state beyond one step. The transactions themselves run in rooms/zone-inventory.ts like every other one.
 */
import {
  CHEST_REJECT_REASONS,
  type ChestAction as WireAction,
  type ChestRejectedMessage,
  type ChestRejectReason,
  type ChestSide,
  type InventoryItemView,
  type ServerMessages,
} from '@ronnage/protocol';
import {
  compareSlotKeys,
  snapshotTotals,
  type ChestSnapshot,
  type InventoryItem,
} from '@ronnage/shared';
import {
  CHEST_COMMANDS,
  chestViewOf,
  INVENTORY_COMMANDS,
  inventoryOf,
  type CHEST_ERRORS,
  type ChestAction,
  type ChestLoadedPayload,
  type EntityId,
  type ReloadPayload,
  type SimEvents,
} from '@ronnage/sim';
import type { CharacterChests, InventoryRepository } from '../../inventory/types';
import { loggableError } from '../../logger';
import type { RoomContext } from '../../rooms/host/room-host';
import type { InventoryService } from '../../rooms/host/tokens';

// The sim speaks the vocabulary of the wire.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const REASONS_MATCH: Same<keyof typeof CHEST_ERRORS, ChestRejectReason> = true;
const ACTIONS_MATCH: Same<ChestAction, WireAction> = true;
void [REASONS_MATCH, ACTIONS_MATCH];

type ChestMessage = 'chest_open' | 'chest_delta' | 'chest_rejected';

export type ZoneChestDeps = Pick<
  RoomContext,
  'sim' | 'content' | 'metrics' | 'log' | 'sendToEntity' | 'characterIdOf'
> & {
  readonly inventory: Pick<InventoryService, 'runExclusive'>;
  readonly repository: Pick<InventoryRepository, 'openChests'>;
};

/** Things as the wire carries them: only its fields, sorted by place. */
function viewsOf(items: readonly InventoryItem[]): InventoryItemView[] {
  return [...items]
    .sort((a, b) => compareSlotKeys(a.slot, b.slot))
    .map(({ slot, instanceId, itemId, qty }) => ({ slot, instanceId, itemId, qty }));
}

/** `chest_rejected` for a `chest.rejected` event. */
export function chestRejectedMessage(
  event: Pick<SimEvents['chest.rejected'], 'action' | 'reason' | 'level' | 'missing'>,
): ChestRejectedMessage {
  const { action, reason, level, missing } = event;
  const message: ChestRejectedMessage = {
    action,
    reason,
    i18nKey: CHEST_REJECT_REASONS[reason].i18nKey,
  };
  const params = {
    ...(level !== undefined && { level }),
    ...(missing !== undefined && { missing }),
  };
  if (Object.keys(params).length > 0) message.params = params;
  return message;
}

export class ZoneChest {
  /** Messages of the running step, in the order of their events. */
  private outbox: Array<() => void> = [];

  constructor(private readonly deps: ZoneChestDeps) {}

  /** Once per room. */
  subscribe(): void {
    const { sim, metrics } = this.deps;
    sim.bus.on('chest.load_requested', (event) => this.load(event));
    sim.bus.on('npc.chest_opened', () => metrics.chest.opens.inc());
    sim.bus.on('chest.opened', (event) => this.onOpened(event));
    sim.bus.on('chest.changed', ({ entity, change, mine }) =>
      this.later(entity, 'chest_delta', {
        chest: change.kind,
        revision: change.revision,
        upserted: viewsOf(change.upserted),
        removed: change.removed,
        ...(change.currency !== undefined && { currency: change.currency }),
        mine,
      }),
    );
    sim.bus.on('chest.rejected', (event) => {
      metrics.chest.rejected.inc({ reason: event.reason });
      this.later(event.entity, 'chest_rejected', chestRejectedMessage(event));
    });
    sim.bus.on('inventory.committed', (event) => this.count(event));
  }

  /** After the step: every `inventory` and `inventory_delta` of it is out. */
  flush(): void {
    const { outbox } = this;
    this.outbox = [];
    for (const send of outbox) send();
  }

  // --- internals ------------------------------------------------------------------------------

  /**
   * Nobody listens now = dropped: the conversation ends with the connection. A talk that ended later in this step has sent its
   * `npc_closed` already: a picture of the chests behind it would open a window nobody on the server knows of.
   */
  private later<K extends ChestMessage>(entity: EntityId, type: K, message: ServerMessages[K]) {
    this.outbox.push(() => {
      if (type !== 'chest_rejected' && !chestViewOf(this.deps.sim.world, entity)) return;
      this.deps.sendToEntity(entity, type, message);
    });
  }

  private load({ entity, npcId, withBag }: SimEvents['chest.load_requested']): void {
    const { sim, inventory, repository, log } = this.deps;
    const answer = (read: CharacterChests | null): void => {
      // The bag may be behind as well, after another change of the character whose answer was lost.
      const known = inventoryOf(sim.world, entity)?.revision ?? Number.POSITIVE_INFINITY;
      if (read && (withBag || known < read.bag.revision)) {
        const { revision, currency, items, buckles } = read.bag;
        const snapshot = { revision, currency, items, ...(buckles && { buckles }) };
        const payload: ReloadPayload = { entity, snapshot };
        sim.enqueue({ type: INVENTORY_COMMANDS.reload, actor: null, payload });
      }
      const chests = read && { own: read.own, shared: read.shared };
      const payload: ChestLoadedPayload = { entity, npcId, chests };
      sim.enqueue({ type: CHEST_COMMANDS.loaded, actor: null, payload });
    };
    const characterId = this.deps.characterIdOf(entity);
    if (characterId === undefined) return answer(null);
    // Queued from inside the task: commands reach the simulation in the order of the transactions.
    void inventory.runExclusive(characterId, async () => {
      let read: CharacterChests | null = null;
      try {
        read = await repository.openChests(characterId);
      } catch (err) {
        log.error({ err: loggableError(err), characterId }, 'chests could not be read');
      }
      answer(read);
    });
  }

  private onOpened({ entity, npcId, own, shared }: SimEvents['chest.opened']): void {
    const rules = this.deps.content.balance.chest;
    if (!rules) return;
    const side = (chest: ChestSnapshot, slots: number): ChestSide => ({
      slots,
      revision: chest.revision,
      currency: chest.currency,
      items: viewsOf(chest.items),
    });
    this.later(entity, 'chest_open', {
      npcId,
      own: side(own, rules.own_slots),
      shared: side(shared, rules.shared_slots),
      sharedPutLevel: rules.shared_put_min_level,
    });
  }

  /** Pieces that went in and out; what only changed its place inside counts nothing. */
  private count({ mutation, chest: after }: SimEvents['inventory.committed']): void {
    if (!mutation.chest || !after) return;
    const { kind } = after;
    const [old, now] = [snapshotTotals(mutation.chest.before).items, snapshotTotals(after).items];
    let [put, taken] = [0, 0];
    for (const itemId of new Set([...old.keys(), ...now.keys()])) {
      const change = (now.get(itemId) ?? 0) - (old.get(itemId) ?? 0);
      if (change > 0) put += change;
      else taken -= change;
    }
    const { moved } = this.deps.metrics.chest;
    if (put > 0) moved.inc({ chest: kind, direction: 'in' }, put);
    if (taken > 0) moved.inc({ chest: kind, direction: 'out' }, taken);
  }
}
