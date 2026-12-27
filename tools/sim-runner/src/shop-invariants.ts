/**
 * M6 invariants of trading (docs/milestones/M6.md §15, ADR 0050), used by the scenario `shop`. They
 * keep state between ticks: one fresh set per run. They read only the public sim API and events.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { Dead, InZone, Inventory, NpcSession, placeFor, Position } from '@ronnage/sim';
import type { AutoCommitInventory } from '@ronnage/sim/testing';
import type { Invariant } from './index';

const listed = (offenders: readonly string[]): string => offenders.slice(0, 5).join('; ');

/** `money_never_negative`: no view and no DB row of a character ever holds less than nothing. */
function moneyNeverNegative(service: { get(): AutoCommitInventory | undefined }): Invariant {
  return {
    id: 'money_never_negative',
    check({ world }) {
      const offenders: string[] = [];
      for (const entity of world.query(Inventory)) {
        const { characterId, currency } = world.require(entity, Inventory);
        const stored = service.get()?.snapshotOf(characterId)?.currency ?? 0;
        for (const value of [currency, stored]) {
          if (!Number.isSafeInteger(value) || value < 0) offenders.push(`${characterId}: ${value}`);
        }
      }
      return offenders.length === 0 ? null : `invalid money: ${listed(offenders)}`;
    },
  };
}

/**
 * `buyback_once`: a committed buy-back takes an entry of a committed sale of the same character, for
 * exactly its price and goods, and no entry is ever taken twice.
 */
function buybackOnce(): Invariant {
  interface Sold {
    characterId: string;
    itemId: string;
    qty: number;
    price: number;
    taken: boolean;
  }
  const sold = new Map<string, Sold>();
  return {
    id: 'buyback_once',
    check(_sim, report) {
      const offenders: string[] = [];
      for (const event of report.events) {
        if (event.type !== 'inventory.committed') continue;
        const { mutation } = event.payload;
        const { shop, characterId } = mutation;
        if (shop?.kind === 'sell') {
          shop.lines?.forEach((line, n) => {
            sold.set(`${mutation.mutationId}-${n}`, { ...line, characterId, taken: false });
          });
        }
        if (shop?.kind !== 'buyback') continue;
        const entry = sold.get(shop.entryId ?? '');
        const gained = mutation.gained?.[0];
        const paid = mutation.ops.find((op) => op.op === 'currency')?.delta ?? 0;
        if (entry?.characterId !== characterId) {
          offenders.push(`${characterId} took back unknown ${shop.entryId}`);
        } else if (entry.taken) {
          offenders.push(`${characterId} took back ${shop.entryId} twice`);
        } else if (
          paid !== -entry.price ||
          gained?.itemId !== entry.itemId ||
          gained.qty !== entry.qty
        ) {
          offenders.push(`${characterId} took back ${shop.entryId} for ${-paid}`);
        }
        if (entry) entry.taken = true;
      }
      return offenders.length === 0 ? null : `buy-back: ${listed(offenders)}`;
    },
  };
}

/**
 * `session_in_range`: at the end of a tick everybody in a conversation is alive and stands within
 * `balance.npc.leave_range_m` of that NPC in the same zone, also of one who walks (M6.5).
 */
function sessionInRange(content: ContentBundle): Invariant {
  const range = content.balance.npc.leave_range_m;
  return {
    id: 'session_in_range',
    check({ world }) {
      const offenders: string[] = [];
      for (const entity of world.query(NpcSession)) {
        const { npcId } = world.require(entity, NpcSession);
        const position = world.get(entity, Position);
        const zone = content.zones[world.get(entity, InZone)?.zoneId ?? ''];
        const npc = zone && placeFor({ world, content }, entity, npcId);
        if (!npc || !position) offenders.push(`#${entity} talks to ${npcId}, who is not here`);
        else if (world.has(entity, Dead)) offenders.push(`#${entity} talks while dead`);
        else {
          const distance = Math.hypot(position.x - npc.x, position.z - npc.z);
          if (distance > range) offenders.push(`#${entity} ${distance.toFixed(2)} m from ${npcId}`);
        }
      }
      return offenders.length === 0 ? null : `conversation: ${listed(offenders)}`;
    },
  };
}

/** Fresh instances; `service` gives the fake InventoryService once the scenario attached it. */
export function createShopInvariants(
  content: ContentBundle,
  service: { get(): AutoCommitInventory | undefined },
): Invariant[] {
  return [moneyNeverNegative(service), buybackOnce(), sessionInRange(content)];
}
