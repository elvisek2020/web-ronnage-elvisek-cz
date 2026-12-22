/**
 * M4.10 automatic loot pickup with a full bag (docs/milestones/M4.10.md §7.5, ADR 0035): the bag of
 * the test class holds 2 slots, both taken by the starter kit (draughts, axe), so the hides of a
 * kill do not fit. The drop stays on the ground, the player gets exactly ONE quiet
 * `loot_rejected {inventory_full, auto: true}` per drop, the coins (always fit) are picked up, a
 * manual pickup still answers without `auto`, and freeing a slot lets the automatic pickup take
 * the hides on a later tick.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import type {
  InventoryDeltaMessage,
  InventoryMessage,
  LootRejectedMessage,
  LootStateView,
  SelfMessage,
  ZoneStateView,
} from '@ronnage/protocol';
import { LOOT_COMMANDS } from '@ronnage/sim';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { inventoryRulesOf } from '../src/inventory';
import {
  createMemoryInventoryRepository,
  type MemoryInventoryRepository,
} from '../src/persistence/memory-inventory';
import { combatContent, COMBAT_ZONE, testDeps, WEAK_MOB, WEAK_MOB_AT } from './fixtures';
import {
  counterValue,
  eventually,
  INV_ITEMS,
  joinAs,
  mobsOf,
  type Player,
  playerOf,
  type RoomHarness,
  simImplements,
  startRoomServer,
  stateOf,
  withInventoryContent,
} from './support-room';

const ZONE = COMBAT_ZONE.id;
const DROP_TABLE = 'drop.test_vole';
const COIN = 'currency.test_coin';
const TIMEOUT_MS = 25_000;

function fullBagContent(): ContentBundle {
  const base = withInventoryContent(combatContent(), { loot: { protect_s: 3, despawn_s: 10 } });
  return {
    ...base,
    balance: { ...base.balance, inventory: { ...base.balance.inventory, slots: 2 } },
    mobs: { ...base.mobs, [WEAK_MOB.id]: { ...WEAK_MOB, drop_table: DROP_TABLE } },
    drop_tables: {
      [DROP_TABLE]: {
        id: DROP_TABLE,
        currency: { min: 5, max: 5, chance: 1 },
        groups: [{ chance: 1, items: [{ item: INV_ITEMS.hide, min: 2, max: 2, weight: 1 }] }],
      },
    },
  };
}

const CONTENT = fullBagContent();
const AUTO_READY = simImplements(CONTENT, LOOT_COMMANDS.setAuto);

let harness: RoomHarness;
let repository: MemoryInventoryRepository;

beforeAll(async () => {
  repository = createMemoryInventoryRepository(inventoryRulesOf(CONTENT));
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({ tokens, characters, zoneId: ZONE, content: CONTENT, inventory: repository }),
  );
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function lootIds(player: Player): number[] {
  const ids: number[] = [];
  (stateOf(player.room).loot as ZoneStateView['loot'] | undefined)?.forEach((l) => ids.push(l.id));
  return ids;
}

function lootViews(player: Player): Pick<LootStateView, 'id' | 'itemId'>[] {
  const drops: Pick<LootStateView, 'id' | 'itemId'>[] = [];
  (stateOf(player.room).loot as ZoneStateView['loot'] | undefined)?.forEach((l) =>
    drops.push({ id: l.id, itemId: l.itemId }),
  );
  return drops;
}

describe.skipIf(!AUTO_READY)('ZoneRoom automatic loot pickup with a full bag (M4.10)', () => {
  it(
    'leaves a drop that does not fit, says so once per drop, and takes it once there is room',
    async () => {
      const fullBefore = await counterValue(harness.deps.metrics.lootRejected, {
        reason: 'inventory_full',
      });
      const character = harness.characters.add({
        name: 'Plnobrasna',
        zoneId: ZONE,
        x: WEAK_MOB_AT.x + 1.5,
        z: WEAK_MOB_AT.z,
      });
      const a = await joinAs(harness, character);
      const { entityId } = await a.log.next<SelfMessage>('self');
      const inventory = await a.log.next<InventoryMessage>('inventory');
      await eventually(() => expect(playerOf(a.room, entityId)).toBeDefined());
      expect(inventory.bagSlots).toBe(2);
      expect(inventory.items.filter((i) => i.slot.startsWith('bag:'))).toHaveLength(2);

      let mobId = 0;
      await eventually(() => {
        const mob = mobsOf(a.room).find((m) => m.templateId === WEAK_MOB.id && !m.dead);
        expect(mob).toBeDefined();
        mobId = mob!.id;
      }, 8000);
      a.room.send('attack', { entityId: mobId });

      // The coins arrive automatically ...
      await eventually(() => {
        const gained = a.log
          .all<InventoryDeltaMessage>('inventory_delta')
          .filter((d) => d.reason === 'loot')
          .flatMap((d) => d.gained ?? []);
        expect(gained).toEqual([{ itemId: COIN, qty: 5 }]);
      }, 10_000);
      // ... the hides stay on the ground with exactly one quiet refusal.
      let hideId = 0;
      await eventually(() => {
        const hide = lootViews(a).find((l) => l.itemId === INV_ITEMS.hide);
        expect(hide).toBeDefined();
        hideId = hide!.id;
      });
      await eventually(() =>
        expect(a.log.all<LootRejectedMessage>('loot_rejected')).toHaveLength(1),
      );
      await sleep(1500); // 15 more ticks: still only one
      expect(a.log.all<LootRejectedMessage>('loot_rejected')).toEqual([
        {
          lootId: hideId,
          reason: 'inventory_full',
          i18nKey: 'error.loot.inventory_full',
          auto: true,
        },
      ]);
      expect(lootIds(a)).toContain(hideId);
      expect(
        await counterValue(harness.deps.metrics.lootRejected, { reason: 'inventory_full' }),
      ).toBe(fullBefore + 1);

      // A manual pickup of the same drop answers without `auto`.
      a.room.send('loot_pickup', { lootId: hideId });
      await expect(a.log.next<LootRejectedMessage>('loot_rejected', 2, 3000)).resolves.toEqual({
        lootId: hideId,
        reason: 'inventory_full',
        i18nKey: 'error.loot.inventory_full',
      });

      // Freeing a bag slot lets the automatic pickup take the hides on a later tick.
      const axe = inventory.items.find((i) => i.itemId === INV_ITEMS.axe);
      expect(axe).toBeDefined();
      a.room.send('item_destroy', { instanceId: axe!.instanceId });
      await eventually(() => {
        const gained = a.log
          .all<InventoryDeltaMessage>('inventory_delta')
          .filter((d) => d.reason === 'loot')
          .flatMap((d) => d.gained ?? []);
        expect(gained).toContainEqual({ itemId: INV_ITEMS.hide, qty: 2 });
      }, 5000);
      await eventually(() => expect(lootIds(a)).not.toContain(hideId));
      await a.room.leave();
    },
    TIMEOUT_MS,
  );
});
