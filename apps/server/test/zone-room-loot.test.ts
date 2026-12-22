/**
 * M5 ground loot through the zone room (docs/milestones/M5.md §6.3 item 7, §12.1 server/W2,
 * ADR 0028): a killed mob's drops appear in `state.loot` (AOI) owned by the top damage dealer,
 * another player gets `not_owner` during the protection, the owner's pickup is one DB transaction
 * (`inventory_delta` reason `loot` with `gained`, the entry disappears for everybody, the loot key
 * is claimed once), protection end (`ownerId` 0, `isProtected` false), despawn, `nothing_nearby`, and a failed DB
 * transaction releases the drop. M4.9: a seated picker out of range gets `out_of_range` with
 * `error.sit_stand_first` (stand up first). The weak test mob drops 5 coins and 2 hides on every kill; loot
 * timers are short (protection 3 s, despawn 8 s).
 *
 * M4.10 (docs/milestones/M4.10.md §7.5, ADR 0035): the manual cases switch the automatic pickup off
 * (`set_auto_loot {on: false}` right after the join); the automatic pickup cases rely on the sim's
 * default (on, no message): drops end in the bag without any `loot_pickup`, `off` keeps them on
 * the ground, `expiring` flips before the despawn, `ronnage_loot_pickups_total{mode}` counts.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  ERROR_CODES,
  type InventoryDeltaMessage,
  type InventoryMessage,
  type InventoryRejectedMessage,
  type LootRejectedMessage,
  type LootStateView,
  type SelfMessage,
  SIT_STAND_FIRST_I18N_KEY,
  type ZoneStateView,
} from '@ronnage/protocol';
import { LOOT_COMMANDS } from '@ronnage/sim';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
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
const PROTECT_S = 3;
const DESPAWN_S = 8;
/** Kills, protection and despawn run in real time (10 Hz). */
const LOOT_TEST_TIMEOUT_MS = 25_000;

function lootContent(): ContentBundle {
  const base = withInventoryContent(combatContent(), {
    loot: { protect_s: PROTECT_S, despawn_s: DESPAWN_S },
  });
  return {
    ...base,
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

const CONTENT = lootContent();
/** The loot module of the sim exists (writer W1). */
const SIM_READY = simImplements(CONTENT, LOOT_COMMANDS.pickup);
/** M4.10: the sim knows `loot.set_auto` (the automatic pickup). */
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

type Joined = Player & { self: number; character: CharacterRecord; inventory: InventoryMessage };

let names = 0;

/**
 * Joins a fresh character at (x, z). M4.10: `autoLoot` false (default, the M5 manual cases) sends
 * `set_auto_loot {on: false}` right after `self`, like the client does with its setting; true sends
 * nothing (the sim's default is on).
 */
async function joinAt(x: number, z: number, autoLoot = false): Promise<Joined> {
  names += 1;
  const character = harness.characters.add({ name: `Sberac${names}`, zoneId: ZONE, x, z });
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  if (!autoLoot) player.room.send('set_auto_loot', { on: false });
  const inventory = await player.log.next<InventoryMessage>('inventory');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, character, inventory };
}

/** `inventory_delta` messages of reason `loot` a player received so far. */
function lootDeltas(player: Player): InventoryDeltaMessage[] {
  return player.log
    .all<InventoryDeltaMessage>('inventory_delta')
    .filter((d) => d.reason === 'loot');
}

/** Ground drops a client currently receives (its AOI), as plain objects. */
function lootOf(player: Player): LootStateView[] {
  const drops: LootStateView[] = [];
  (stateOf(player.room).loot as ZoneStateView['loot'] | undefined)?.forEach((l) => {
    drops.push({
      id: l.id,
      itemId: l.itemId,
      nameKey: l.nameKey,
      rarity: l.rarity,
      qty: l.qty,
      x: l.x,
      z: l.z,
      ownerId: l.ownerId,
      isProtected: l.isProtected,
      expiring: l.expiring,
    });
  });
  return drops.sort((a, b) => a.id - b.id);
}

/** `killer` kills the weak mob; resolves with the drops of that kill as `killer` sees them. */
async function killForLoot(killer: Joined): Promise<{ coins: LootStateView; hide: LootStateView }> {
  const known = new Set(lootOf(killer).map((l) => l.id));
  let mobId = 0;
  await eventually(() => {
    const mob = mobsOf(killer.room).find((m) => m.templateId === WEAK_MOB.id && !m.dead);
    expect(mob).toBeDefined();
    mobId = mob!.id;
  }, 8000);
  killer.room.send('attack', { entityId: mobId });
  let fresh: LootStateView[] = [];
  await eventually(() => {
    fresh = lootOf(killer).filter((l) => !known.has(l.id));
    expect(fresh).toHaveLength(2);
  }, 10_000);
  return {
    coins: fresh.find((l) => l.itemId === COIN)!,
    hide: fresh.find((l) => l.itemId === INV_ITEMS.hide)!,
  };
}

/** Sends a message and waits for the next message of `type`. */
async function sendAndWait<T>(
  player: Player,
  message: string,
  payload: unknown,
  type: string,
  timeout = 3000,
): Promise<T> {
  const count = player.log.all(type).length + 1;
  player.room.send(message, payload);
  return player.log.next<T>(type, count, timeout);
}

describe.skipIf(!SIM_READY)('ZoneRoom loot', () => {
  it(
    'drops owned loot in the AOI; others get not_owner; the owner picks it up once',
    async () => {
      const a = await joinAt(WEAK_MOB_AT.x + 1.5, WEAK_MOB_AT.z);
      const b = await joinAt(WEAK_MOB_AT.x - 1.5, WEAK_MOB_AT.z);
      const droppedBefore = await counterValue(harness.deps.metrics.lootDropped, {
        kind: 'currency',
      });
      const { coins, hide } = await killForLoot(a);
      expect(coins).toMatchObject({
        qty: 5,
        nameKey: CONTENT.balance.currency.name_key,
        rarity: 'common',
        ownerId: a.self,
        isProtected: true,
      });
      expect(hide).toMatchObject({
        qty: 2,
        nameKey: 'item.test_hide.name',
        rarity: 'common',
        ownerId: a.self,
      });
      expect(
        await counterValue(harness.deps.metrics.lootDropped, { kind: 'currency' }),
      ).toBeGreaterThan(droppedBefore);
      await eventually(() => expect(lootOf(b).map((l) => l.id)).toContain(coins.id));

      const refused = await sendAndWait<LootRejectedMessage>(
        b,
        'loot_pickup',
        { lootId: coins.id },
        'loot_rejected',
      );
      expect(refused).toEqual({
        lootId: coins.id,
        reason: 'not_owner',
        i18nKey: 'error.loot.not_owner',
      });

      const delta = await sendAndWait<InventoryDeltaMessage>(
        a,
        'loot_pickup',
        { lootId: coins.id },
        'inventory_delta',
        5000,
      );
      expect(delta).toEqual({
        revision: a.inventory.revision + 1,
        reason: 'loot',
        upserted: [],
        removed: [],
        currency: 5,
        gained: [{ itemId: COIN, qty: 5 }],
      });
      await eventually(() => {
        expect(lootOf(a).map((l) => l.id)).not.toContain(coins.id);
        expect(lootOf(b).map((l) => l.id)).not.toContain(coins.id);
      });
      const rows = repository.ledger.filter(
        (row) => row.characterId === a.character.id && row.reason === 'loot',
      );
      expect(rows.length).toBeGreaterThan(0);
      const lootKey = rows[0]!.sourceRef!;
      expect(lootKey).toMatch(/^[0-9a-f-]{36}:\d+$/);
      expect(lootKey.endsWith(`:${coins.id}`)).toBe(true);
      expect(repository.lootKeys.has(lootKey)).toBe(true);

      const hideDelta = await sendAndWait<InventoryDeltaMessage>(
        a,
        'loot_pickup_nearest',
        {},
        'inventory_delta',
        5000,
      );
      expect(hideDelta).toMatchObject({
        reason: 'loot',
        upserted: [{ itemId: INV_ITEMS.hide, qty: 2 }],
        gained: [{ itemId: INV_ITEMS.hide, qty: 2 }],
      });
      expect(hideDelta.currency).toBeUndefined();
      expect(
        await counterValue(harness.deps.metrics.lootRemoved, { reason: 'picked_up' }),
      ).toBeGreaterThanOrEqual(2);
    },
    LOOT_TEST_TIMEOUT_MS,
  );

  it(
    'anybody may pick up after the protection; unpicked drops despawn',
    async () => {
      const a = await joinAt(WEAK_MOB_AT.x + 1.5, WEAK_MOB_AT.z + 1);
      const b = await joinAt(WEAK_MOB_AT.x - 1.5, WEAK_MOB_AT.z + 1);
      const { coins, hide } = await killForLoot(a);
      await eventually(
        () => {
          const seen = lootOf(b).find((l) => l.id === coins.id);
          expect(seen?.ownerId).toBe(0);
          expect(seen?.isProtected).toBe(false);
        },
        (PROTECT_S + 2) * 1000,
      );
      // Both race for the now unprotected coins in the same tick: exactly one wins.
      const keysBefore = repository.lootKeys.size;
      a.room.send('loot_pickup', { lootId: coins.id });
      b.room.send('loot_pickup', { lootId: coins.id });
      await eventually(() => {
        const outcomes = [a, b].flatMap((p) => [
          ...p.log.all<InventoryDeltaMessage>('inventory_delta'),
          ...p.log.all<LootRejectedMessage>('loot_rejected'),
        ]);
        expect(outcomes).toHaveLength(2);
      }, 5000);
      const winners = [a, b].filter((p) => p.log.all('inventory_delta').length === 1);
      expect(winners).toHaveLength(1);
      expect(winners[0]!.log.all<InventoryDeltaMessage>('inventory_delta')[0]).toMatchObject({
        reason: 'loot',
        currency: 5,
      });
      const loser = winners[0] === a ? b : a;
      expect(['claimed', 'not_found']).toContain(
        loser.log.all<LootRejectedMessage>('loot_rejected')[0]?.reason,
      );
      // One claimed loot key for the race (each room instance has its own key prefix).
      expect(repository.lootKeys.size).toBe(keysBefore + 1);

      await eventually(
        () => expect(lootOf(a).map((l) => l.id)).not.toContain(hide.id),
        (DESPAWN_S + 2) * 1000,
      );
      expect(
        await counterValue(harness.deps.metrics.lootRemoved, { reason: 'despawned' }),
      ).toBeGreaterThanOrEqual(1);
    },
    LOOT_TEST_TIMEOUT_MS,
  );

  it(
    'a failed pickup transaction answers failed and releases the drop',
    async () => {
      const a = await joinAt(WEAK_MOB_AT.x + 1.5, WEAK_MOB_AT.z - 1);
      const { coins } = await killForLoot(a);
      repository.failNext('db_error');
      const failed = await sendAndWait<LootRejectedMessage>(
        a,
        'loot_pickup',
        { lootId: coins.id },
        'loot_rejected',
        5000,
      );
      expect(failed).toEqual({
        lootId: coins.id,
        reason: 'failed',
        i18nKey: 'error.inventory.failed',
      });
      expect(lootOf(a).map((l) => l.id)).toContain(coins.id);
      const delta = await sendAndWait<InventoryDeltaMessage>(
        a,
        'loot_pickup',
        { lootId: coins.id },
        'inventory_delta',
        5000,
      );
      expect(delta).toMatchObject({ reason: 'loot', gained: [{ itemId: COIN, qty: 5 }] });
    },
    LOOT_TEST_TIMEOUT_MS,
  );

  it(
    'M4.9: a seated pickup out of range answers out_of_range with the stand-first key',
    async () => {
      const a = await joinAt(WEAK_MOB_AT.x + 1.5, WEAK_MOB_AT.z + 2);
      // b never fights (may sit) and stays out of pickup_range_m but within approach_max_m.
      const b = await joinAt(WEAK_MOB_AT.x - 12, WEAK_MOB_AT.z + 2);
      const { coins } = await killForLoot(a);
      await eventually(
        () => expect(lootOf(b).find((l) => l.id === coins.id)?.isProtected).toBe(false),
        (PROTECT_S + 2) * 1000,
      );
      const before = await counterValue(harness.deps.metrics.standFirstRefusals, {
        intent: 'pickup',
      });
      b.room.send('sit', { sit: true });
      await eventually(() => expect(playerOf(b.room, b.self)?.sitting).toBe(true));
      const refused = await sendAndWait<LootRejectedMessage>(
        b,
        'loot_pickup',
        { lootId: coins.id },
        'loot_rejected',
      );
      expect(refused).toEqual({
        lootId: coins.id,
        reason: 'out_of_range',
        i18nKey: SIT_STAND_FIRST_I18N_KEY,
      });
      await sleep(300);
      expect(playerOf(b.room, b.self)?.sitting).toBe(true);
      expect(playerOf(b.room, b.self)?.moving).toBe(false);
      expect(lootOf(b).map((l) => l.id)).toContain(coins.id);
      expect(
        await counterValue(harness.deps.metrics.standFirstRefusals, { intent: 'pickup' }),
      ).toBe(before + 1);
    },
    LOOT_TEST_TIMEOUT_MS,
  );

  it('answers nothing_nearby and not_found for pickups without a drop', async () => {
    const a = await joinAt(COMBAT_ZONE.spawn_point.x, COMBAT_ZONE.spawn_point.z);
    expect(
      await sendAndWait<LootRejectedMessage>(a, 'loot_pickup_nearest', {}, 'loot_rejected'),
    ).toEqual({ lootId: null, reason: 'nothing_nearby', i18nKey: 'error.loot.nothing_nearby' });
    await sleep(300);
    expect(
      await sendAndWait<LootRejectedMessage>(
        a,
        'loot_pickup',
        { lootId: 999_999 },
        'loot_rejected',
      ),
    ).toEqual({ lootId: 999_999, reason: 'not_found', i18nKey: 'error.loot.not_found' });
  });
});

describe.skipIf(!AUTO_READY)('ZoneRoom automatic loot pickup (M4.10)', () => {
  it(
    'picks up own drops without any pickup message; another player leaves them alone',
    async () => {
      const autoBefore = await counterValue(harness.deps.metrics.lootPickups, { mode: 'auto' });
      const a = await joinAt(WEAK_MOB_AT.x + 1.5, WEAK_MOB_AT.z + 2, true);
      const b = await joinAt(WEAK_MOB_AT.x - 1.5, WEAK_MOB_AT.z + 2, true);
      const sentBefore = a.log.all('loot_rejected').length;
      const { coins, hide } = await killForLoot(a);
      await eventually(() => {
        const gained = lootDeltas(a).flatMap((d) => d.gained ?? []);
        expect(gained).toEqual(
          expect.arrayContaining([
            { itemId: COIN, qty: 5 },
            { itemId: INV_ITEMS.hide, qty: 2 },
          ]),
        );
      }, 5000);
      await eventually(() => {
        expect(lootOf(a).map((l) => l.id)).not.toContain(coins.id);
        expect(lootOf(a).map((l) => l.id)).not.toContain(hide.id);
      });
      // B stood next to A's protected drops with auto pickup on and got none of them.
      expect(lootDeltas(b)).toEqual([]);
      expect(a.log.all('loot_rejected')).toHaveLength(sentBefore);
      // Every committed pickup went through the ledger with the loot claim key.
      const keys = repository.ledger
        .filter((row) => row.characterId === a.character.id && row.reason === 'loot')
        .map((row) => row.sourceRef ?? '');
      expect(keys.some((key) => key.endsWith(`:${coins.id}`))).toBe(true);
      expect(keys.some((key) => key.endsWith(`:${hide.id}`))).toBe(true);
      expect(await counterValue(harness.deps.metrics.lootPickups, { mode: 'auto' })).toBe(
        autoBefore + 2,
      );
    },
    LOOT_TEST_TIMEOUT_MS,
  );

  it(
    'set_auto_loot off keeps drops on the ground, on picks them up again',
    async () => {
      const manualBefore = await counterValue(harness.deps.metrics.lootPickups, {
        mode: 'manual',
      });
      const a = await joinAt(WEAK_MOB_AT.x + 1.5, WEAK_MOB_AT.z - 2);
      const { coins, hide } = await killForLoot(a);
      await sleep(1200);
      expect(lootDeltas(a)).toEqual([]);
      expect(lootOf(a).map((l) => l.id)).toEqual(expect.arrayContaining([coins.id, hide.id]));

      a.room.send('set_auto_loot', { on: true });
      await eventually(() => expect(lootDeltas(a)).toHaveLength(2), 5000);
      await eventually(() => expect(lootOf(a).map((l) => l.id)).not.toContain(coins.id));
      // Nothing manual happened.
      expect(await counterValue(harness.deps.metrics.lootPickups, { mode: 'manual' })).toBe(
        manualBefore,
      );
    },
    LOOT_TEST_TIMEOUT_MS,
  );

  it(
    'flags a drop as expiring before it despawns',
    async () => {
      const a = await joinAt(WEAK_MOB_AT.x + 1.5, WEAK_MOB_AT.z);
      const { hide } = await killForLoot(a);
      expect(hide.expiring).toBe(false);
      const warningS = CONTENT.balance.loot.expiry_warning_s;
      expect(warningS).toBeLessThan(DESPAWN_S);
      // expiring flips at despawn − warning while the drop is still on the ground ...
      await eventually(
        () => expect(lootOf(a).find((l) => l.id === hide.id)?.expiring).toBe(true),
        (DESPAWN_S - warningS + 2) * 1000,
      );
      // ... and the drop is gone at the despawn.
      await eventually(
        () => expect(lootOf(a).map((l) => l.id)).not.toContain(hide.id),
        (warningS + 2) * 1000,
      );
    },
    LOOT_TEST_TIMEOUT_MS,
  );

  it(
    'defers an inventory command behind a pending automatic claim instead of refusing it busy',
    async () => {
      repository.setApplyDelayMs(800);
      try {
        const a = await joinAt(WEAK_MOB_AT.x + 1.5, WEAK_MOB_AT.z + 2, true);
        await killForLoot(a);
        // The first automatic claim is being saved for ~800 ms: the command waits for it.
        await sleep(150);
        const count = a.log.all('inventory_rejected').length + 1;
        a.room.send('item_use', { instanceId: '00000000-0000-4000-8000-00000000dead' });
        const rejected = await a.log.next<InventoryRejectedMessage>(
          'inventory_rejected',
          count,
          5000,
        );
        expect(rejected).toMatchObject({ action: 'use', reason: 'not_found' });
        // It ran only after the automatic claim's commit (review correctness-1).
        expect(lootDeltas(a).length).toBeGreaterThanOrEqual(1);
        expect(
          a.log.all<InventoryRejectedMessage>('inventory_rejected').map((r) => r.reason),
        ).not.toContain('busy');
      } finally {
        repository.setApplyDelayMs(0);
      }
    },
    LOOT_TEST_TIMEOUT_MS,
  );

  it(
    'a failed automatic claim is reported once, quietly, and not retried',
    async () => {
      const a = await joinAt(WEAK_MOB_AT.x + 1.5, WEAK_MOB_AT.z - 2, true);
      repository.failNext('db_error');
      await killForLoot(a);
      await eventually(() => expect(lootDeltas(a)).toHaveLength(1), 5000);
      await sleep(1500);
      const auto = a.log.all<LootRejectedMessage>('loot_rejected').filter((r) => r.auto === true);
      expect(auto).toHaveLength(1);
      expect(auto[0]).toMatchObject({ reason: 'failed', auto: true });
      expect(lootOf(a).map((l) => l.id)).toContain(auto[0]!.lootId);
      expect(lootDeltas(a)).toHaveLength(1);
    },
    LOOT_TEST_TIMEOUT_MS,
  );

  it('rate-limits set_auto_loot at 2 per second', async () => {
    const a = await joinAt(COMBAT_ZONE.spawn_point.x, COMBAT_ZONE.spawn_point.z, true);
    const limitedBefore = await counterValue(harness.deps.metrics.msgsRateLimited);
    for (let i = 0; i < 3; i++) a.room.send('set_auto_loot', { on: i % 2 === 0 });
    await expect(a.log.next('error')).resolves.toEqual(ERROR_CODES.rate_limited);
    expect(await counterValue(harness.deps.metrics.msgsRateLimited)).toBe(limitedBefore + 1);
    await sleep(1100);
    a.room.send('set_auto_loot', { on: 'yes' });
    await expect(a.log.next('error', 2)).resolves.toEqual(ERROR_CODES.invalid_message);
  });
});

describe('ZoneRoom loot state', () => {
  it('starts with an empty loot map and no rare mob in the test zone', async () => {
    const a = await joinAt(COMBAT_ZONE.spawn_point.x, COMBAT_ZONE.spawn_point.z);
    await sleep(200);
    expect(lootOf(a)).toEqual([]);
    expect(mobsOf(a.room).every((m) => !m.rare)).toBe(true);
  });
});
