/**
 * M6 people, dialogue and shops (ADR 0049, ADR 0050, docs/milestones/M6.md §8.2, §10): the room
 * adapter of the sim modules `npc` and `shop`, like ZoneWorld (zone-world.ts). The six client
 * messages map 1:1 to sim commands (commands.ts); this adapter
 *
 * - turns sim events into the owner's messages: `npc.dialogue` → `npc_dialogue`, `npc.shop_opened` →
 *   `shop_open`, `npc.closed` → `npc_closed`, `npc.approach_failed` and refused `npc.*` commands →
 *   `npc_rejected`;
 * - answers every refused or failed trade from the ONE event `shop.rejected` → `shop_rejected`
 *   (refusals of `shop.*` in the tick report and in `inventory.intent_rejected` are ignored on
 *   purpose: they would be a second answer); `price_changed` is followed by a fresh `shop_open`;
 * - sends `shop_buyback_list` at the end of the step in which a trade committed, so it always follows
 *   the `inventory_delta` (zone-inventory.ts). Nothing is sent for a trade before its commit;
 * - queues the trusted `npc.cancel` for takeover, reconnection, combat-logout linger and drain.
 *
 * No state of its own beyond one step: the session lives in the sim, the buy-back list in the sim by
 * character id, items and money in the DB.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  NPC_REJECT_REASONS,
  SHOP_REJECT_REASONS,
  type NPC_CLOSE_REASONS,
  type NpcDialogueMessage,
  type NpcRejectedMessage,
  type NpcRejectReason,
  type ServerMessages,
  type ShopAction,
  type ShopOpenMessage,
  type ShopRejectedMessage,
  type ShopRejectReason,
} from '@ronnage/protocol';
import {
  buybackOf,
  dialogueViewOf,
  NPC_COMMANDS,
  npcSessionOf,
  shopOffersOf,
  type Command,
  type DialogueView,
  type EntityId,
  type NpcCancelPayload,
  type SHOP_ERRORS,
  type ShopTradeKind,
  type SIM_NPC_CLOSE_REASONS,
  type SimEvents,
  type Simulation,
  type TickReport,
} from '@ronnage/sim';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';

// --- compile-time guard: the sim mirrors the protocol vocabulary (docs/milestones/M6.md §8.2) ----

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const CLOSE_REASONS_MATCH: Same<typeof SIM_NPC_CLOSE_REASONS, typeof NPC_CLOSE_REASONS> = true;
const SHOP_REASONS_MATCH: Same<keyof typeof SHOP_ERRORS, ShopRejectReason> = true;
const SHOP_ACTIONS_MATCH: Same<ShopTradeKind, ShopAction> = true;
void [CLOSE_REASONS_MATCH, SHOP_REASONS_MATCH, SHOP_ACTIONS_MATCH];

/** What the zone room provides (implemented in ZoneRoom.ts). */
export interface ZoneNpcHost {
  /**
   * Sends to the current (non-lingering, not reconnecting) binding of a player entity; false when
   * there is none.
   */
  sendToEntity<T extends keyof ServerMessages>(
    entity: EntityId,
    type: T,
    message: ServerMessages[T],
  ): boolean;
  /** Character id of a spawned player entity, else undefined. */
  characterIdOf(entity: EntityId): string | undefined;
}

export interface ZoneNpcDeps {
  readonly content: ContentBundle;
  readonly sim: Simulation;
  readonly metrics: ServerMetrics;
  readonly log: Logger;
}

/** Metric label for ids that are not in the content (never a string a client made up). */
export const UNKNOWN_LABEL = 'unknown';

/** Sim `NPC_ERRORS` code → protocol reason (`forbidden` and unknown codes → `invalid`). */
export function npcRejectReasonOf(code: string): NpcRejectReason {
  return Object.hasOwn(NPC_REJECT_REASONS, code) ? (code as NpcRejectReason) : 'invalid';
}

/** `npc_rejected` for a refused `npc.*` command or a failed approach. */
export function npcRejectedMessage(npcId: string, code: string, seq?: number): NpcRejectedMessage {
  const reason = npcRejectReasonOf(code);
  const message: NpcRejectedMessage = {
    npcId,
    reason,
    i18nKey: NPC_REJECT_REASONS[reason].i18nKey,
  };
  if (seq !== undefined) message.seq = seq;
  return message;
}

/** `shop_rejected` for a `shop.rejected` event (`missing` only with `not_enough_gold`). */
export function shopRejectedMessage(
  event: Pick<SimEvents['shop.rejected'], 'action' | 'reason' | 'missing'>,
): ShopRejectedMessage {
  const { action, reason, missing } = event;
  const message: ShopRejectedMessage = {
    action,
    reason,
    i18nKey: SHOP_REJECT_REASONS[reason].i18nKey,
  };
  if (reason === 'not_enough_gold' && missing !== undefined) message.params = { missing };
  return message;
}

/** `npc_dialogue` of a conversation's current node: ids, kinds and text keys, no conditions. */
export function npcDialogueMessage(view: DialogueView): NpcDialogueMessage {
  return {
    npcId: view.npcId,
    node: view.node,
    textKey: view.textKey,
    options: view.options.map(({ id, kind, text_key }) => ({ id, kind, textKey: text_key })),
  };
}

export class ZoneNpc {
  /** Players whose buy-back list changed in the current step (answered after its deltas). */
  private readonly buybackChanged = new Set<EntityId>();

  constructor(
    private readonly deps: ZoneNpcDeps,
    private readonly host: ZoneNpcHost,
  ) {}

  /** Subscribes to the sim events (call once in onCreate). */
  subscribe(): void {
    const { bus } = this.deps.sim;
    const on = <K extends keyof SimEvents>(type: K, handler: (event: SimEvents[K]) => void) =>
      bus.on(type, (event) => this.guard(type, () => handler(event)));
    on('npc.dialogue', (event) => this.onDialogue(event));
    on('npc.talked', ({ npcId }) =>
      this.deps.metrics.npc.dialogues.inc({ npc: this.npcLabel(npcId) }),
    );
    on('npc.shop_opened', ({ entity }) => this.sendShop(entity));
    on('npc.closed', ({ entity, npcId, reason }) =>
      this.host.sendToEntity(entity, 'npc_closed', { npcId, reason }),
    );
    on('npc.approach_failed', ({ entity, npcId, reason, seq }) =>
      this.host.sendToEntity(entity, 'npc_rejected', npcRejectedMessage(npcId, reason, seq)),
    );
    on('shop.rejected', (event) => this.onShopRejected(event));
    on('shop.buyback_changed', ({ entity }) => {
      if (entity !== null) this.buybackChanged.add(entity);
    });
    on('inventory.committed', (event) => this.onCommitted(event));
  }

  /**
   * Queues the trusted `npc.cancel` (takeover, reconnection, linger, drain): the client closed its
   * windows on `self` (or is gone), so the server's session ends too. No-op without one.
   */
  cancel(entity: EntityId | null): void {
    if (entity === null) return;
    const command: Command<NpcCancelPayload> = {
      type: NPC_COMMANDS.cancel,
      actor: null,
      payload: { entity },
    };
    this.deps.sim.enqueue(command);
  }

  /**
   * After every step: refused `npc_interact` / `npc_choose`, then the changed buy-back lists of
   * players who still have the trade open (everybody else gets the list with the next `shop_open`).
   */
  handleTickReport(report: TickReport): void {
    for (const { command, result } of report.commands) {
      if (result.ok || command.actor === null) continue;
      if (command.type !== NPC_COMMANDS.interact && command.type !== NPC_COMMANDS.choose) continue;
      const { npcId, seq } = command.payload as { npcId: string; seq?: number };
      this.host.sendToEntity(
        command.actor,
        'npc_rejected',
        npcRejectedMessage(npcId, result.reason, seq),
      );
    }
    for (const entity of this.buybackChanged) {
      const session = npcSessionOf(this.deps.sim.world, entity);
      if (!session?.shop) continue;
      this.host.sendToEntity(entity, 'shop_buyback_list', {
        npcId: session.npcId,
        entries: this.buybackEntries(entity),
      });
    }
    this.buybackChanged.clear();
  }

  // --- internals ------------------------------------------------------------------------------

  private onDialogue({ entity, npcId, node }: SimEvents['npc.dialogue']): void {
    const view = dialogueViewOf(this.deps.sim, entity);
    if (!view) {
      this.deps.log.error({ npcId, node }, 'dialogue node without content');
      return;
    }
    this.host.sendToEntity(entity, 'npc_dialogue', npcDialogueMessage(view));
  }

  /** `shop_open` of the entity's running trade; no-op without one. */
  private sendShop(entity: EntityId): void {
    const { sim, content } = this.deps;
    const session = npcSessionOf(sim.world, entity);
    if (!session?.shop) return;
    const shopId = this.shopOf(session.npcId);
    const shop = shopId === undefined ? undefined : content.shops[shopId];
    if (!shop) return;
    const message: ShopOpenMessage = {
      npcId: session.npcId,
      shopId: shop.id,
      nameKey: shop.name_key,
      offers: shopOffersOf(content, shop.id),
      buyback: this.buybackEntries(entity),
    };
    this.host.sendToEntity(entity, 'shop_open', message);
  }

  private buybackEntries(entity: EntityId): ShopOpenMessage['buyback'] {
    const characterId = this.host.characterIdOf(entity);
    if (characterId === undefined) return [];
    return buybackOf(this.deps.sim.world, characterId).map(({ entryId, itemId, qty, price }) => ({
      entryId,
      itemId,
      qty,
      price,
    }));
  }

  private onShopRejected(event: SimEvents['shop.rejected']): void {
    const { entity, action, npcId, reason } = event;
    this.deps.metrics.npc.trades.inc({
      shop: this.shopOf(npcId) ?? UNKNOWN_LABEL,
      action,
      result: reason,
    });
    this.host.sendToEntity(entity, 'shop_rejected', shopRejectedMessage(event));
    if (reason === 'price_changed') this.sendShop(entity);
  }

  /** Metrics of a trade the DB committed (also when its character already left). */
  private onCommitted({ mutation }: SimEvents['inventory.committed']): void {
    const { shop } = mutation;
    if (!shop) return;
    const { trades, items } = this.deps.metrics.npc;
    trades.inc({ shop: shop.shopId, action: shop.kind, result: 'ok' });
    const moved = shop.kind === 'sell' ? shop.lines : mutation.gained;
    for (const { itemId, qty } of moved ?? []) {
      const { content } = this.deps;
      const item = Object.hasOwn(content.items, itemId) ? content.items[itemId] : undefined;
      items.inc({ action: shop.kind, type: item?.type ?? UNKNOWN_LABEL }, qty);
    }
  }

  private npcLabel(npcId: string): string {
    return Object.hasOwn(this.deps.content.npcs, npcId) ? npcId : UNKNOWN_LABEL;
  }

  /** Shop id of an NPC of the content; undefined for unknown ids and people without a shop. */
  private shopOf(npcId: string): string | undefined {
    const { npcs, shops } = this.deps.content;
    const shopId = Object.hasOwn(npcs, npcId) ? npcs[npcId]?.shop : undefined;
    return shopId !== undefined && Object.hasOwn(shops, shopId) ? shopId : undefined;
  }

  /** Sim event handlers must never throw into `sim.step()`. */
  private guard(label: string, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      this.deps.log.error({ err: loggableError(err), event: label }, 'npc event handler failed');
    }
  }
}
