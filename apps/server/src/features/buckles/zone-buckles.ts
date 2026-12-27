/**
 * What the owner hears of its buckles (`buckles`, `buckle_rejected`) and what everybody sees (`PlayerState.buckles`), V3, ADR 0097,
 * docs/modules/buckles.md. Steps come with the inventory, are changed and read again with it (rooms/zone-inventory.ts); here is no state beyond
 * one step of the simulation. While the content keeps buckles asleep nothing is said and nothing is shown, whatever the database holds.
 */
import {
  BUCKLE_REJECT_REASONS,
  type BuckleRejectedMessage,
  type BuckleRejectReason,
  encodeBuckles,
} from '@ronnage/protocol';
import { activeBuckles } from '@ronnage/shared';
import {
  type BUCKLES_ERRORS,
  type EntityId,
  inventoryOf,
  isBot,
  type SimEvents,
} from '@ronnage/sim';
import type { Member, RoomContext } from '../../rooms/host/room-host';

// The sim speaks the vocabulary of the wire.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const REASONS_MATCH: Same<keyof typeof BUCKLES_ERRORS, BuckleRejectReason> = true;
void REASONS_MATCH;

export function buckleRejectedMessage({
  slot,
  reason,
  level,
  missing,
}: Omit<SimEvents['buckles.rejected'], 'entity'>): BuckleRejectedMessage {
  const params = {
    ...(level !== undefined && { level }),
    ...(missing !== undefined && { missing }),
  };
  const { i18nKey } = BUCKLE_REJECT_REASONS[reason];
  return { slot, reason, i18nKey, ...(Object.keys(params).length > 0 && { params }) };
}

export class ZoneBuckles {
  /** Messages of the running step: `buckles` has to follow the `inventory_delta` or `inventory` of its step. */
  private outbox: Array<() => void> = [];

  constructor(
    private readonly room: Pick<RoomContext, 'sim' | 'state' | 'content' | 'sendToEntity'>,
  ) {}

  private get awake(): boolean {
    return activeBuckles(this.room.content.balance) !== undefined;
  }

  subscribe(): void {
    const { bus } = this.room.sim;
    // Also asleep: whoever sends the message all the same learns that nobody tempers buckles.
    bus.on('buckles.rejected', ({ entity, ...why }) => {
      const message = buckleRejectedMessage(why);
      this.outbox.push(() => this.room.sendToEntity(entity, 'buckle_rejected', message));
    });
    if (!this.awake) return;
    bus.on('presence.player_entered', ({ entity }) => this.show(entity));
    bus.on('inventory.buckles_changed', ({ entity }) => {
      this.show(entity);
      const steps = this.stepsOf(entity);
      this.outbox.push(() => this.room.sendToEntity(entity, 'buckles', { steps }));
    });
  }

  sendJoinState({ entity, client }: Member): void {
    if (!this.awake || isBot(this.room.sim.world, entity)) return;
    client.send('buckles', { steps: this.stepsOf(entity) });
  }

  /** After the step: everything the inventory had to say is out. */
  flush(): void {
    const { outbox } = this;
    this.outbox = [];
    for (const send of outbox) send();
  }

  private stepsOf(entity: EntityId) {
    return { ...inventoryOf(this.room.sim.world, entity)?.buckles };
  }

  private show(entity: EntityId): void {
    const player = this.room.state.players.get(String(entity));
    const text = encodeBuckles(this.stepsOf(entity));
    if (player && (player.buckles ?? '') !== text) player.buckles = text;
  }
}
