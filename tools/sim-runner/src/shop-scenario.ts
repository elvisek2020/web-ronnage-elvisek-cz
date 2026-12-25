/**
 * sim-runner scenario `shop` (docs/milestones/M6.md §15): characters live next to the traders of the
 * zone (in turn, so every shop gets customers). Each one repeats: hunt a while when mobs of its level
 * are near, walk home, talk to the trader, sell what it does not need, take the last sale back now and
 * then (twice in one tick), buy an upgrade and draughts, wear them, and leave: with a word, by walking
 * away, or by a disconnect right behind a sale (it returns a moment later with its bag from the DB).
 * Every trade goes through the fake InventoryService with a short commit delay, so the invariants of
 * `shop-invariants.ts` and `ledger_matches_inventory` see trades that commit after their owner left.
 * Deterministic: the scenario PRNG only picks the start points.
 */
import type { Item, NpcPlacement } from '@ronnage/content-schema';
import {
  buyUnitPrice,
  isBagSlotKey,
  isJunk,
  sellTotal,
  sellUnitPrice,
  type InventoryItem,
  type InventorySnapshot,
} from '@ronnage/shared';
import {
  buybackOf,
  COMBAT_COMMANDS,
  createRng,
  Dead,
  dialogueViewOf,
  findPlayerEntity,
  GM_COMMANDS,
  INVENTORY_COMMANDS,
  inventorySnapshotOf,
  isInCombat,
  isInventoryBusy,
  isMoving,
  Level,
  MOVEMENT_COMMANDS,
  Mob,
  NPC_COMMANDS,
  NpcApproach,
  npcSessionOf,
  Player,
  Position,
  PRESENCE_COMMANDS,
  SHOP_COMMANDS,
  VITALS_COMMANDS,
  type EntityId,
  type Simulation,
  type SpawnPayload,
} from '@ronnage/sim';
import { autoCommitInventory, type AutoCommitInventory } from '@ronnage/sim/testing';
import { nearestLivingMob } from './combat-scenario';
import { createInventoryInvariants } from './invariants';
import { starterInventory } from './loot-scenario';
import { cellIndexAt, cellsWithin, ScenarioError, scenarioGrid } from './nav';
import {
  pickScenarioZone,
  populateTracker,
  SCENARIO_SEED_SALT,
  scenarioInvariants,
  type Scenario,
  type ShopStats,
  type WalkersOptions,
} from './scenario';
import { createShopInvariants } from './shop-invariants';

export const SHOP_DEFAULTS = {
  walkers: 40,
  ticks: 3000,
  /** A character decides every this many ticks. */
  decisionTicks: 5,
  /** Ticks between a trade request and its commit. */
  commitDelayTicks: 2,
  /** Start 8–20 m from the trader. */
  startRingM: { min: 8, max: 20 },
  /** Hunt mobs this near, at most this long per round. */
  huntRadiusM: 60,
  huntTicks: 400,
  /** Draughts to carry. */
  draughts: 5,
  /** Every n-th character disconnects right behind its sale. */
  dropEvery: 4,
  awayTicks: 12,
} as const;

/** Salt of this scenario's own PRNG. */
const SHOP_SEED_SALT = 0x3c6ef372;

type Phase = 'hunt' | 'home' | 'trade' | 'away';

interface Trader {
  readonly index: number;
  readonly characterId: string;
  readonly classId: string;
  readonly npc: NpcPlacement;
  readonly shopId: string;
  readonly level: number;
  readonly start: { x: number; z: number };
  phase: Phase;
  nextTick: number;
  /** Tick in which the phase must end. */
  until: number;
  /** Finished visits. */
  visits: number;
  /** Steps done in this visit. */
  sold: boolean;
  tookBack: boolean;
  bought: number;
  seq: number;
}

const bump = (record: Record<string, number>, key: string): void => {
  record[key] = (record[key] ?? 0) + 1;
};

function score(item: Item | undefined): number {
  const stats = item?.stats;
  if (!stats) return 0;
  const { patk = 0, pdef = 0, matk = 0, mdef = 0, max_hp = 0, max_mp = 0 } = stats;
  return patk + pdef + matk + mdef + (max_hp + max_mp) / 10 + (stats.atk_speed_pct ?? 0) / 5;
}

export function createShopScenario(options: WalkersOptions): Scenario {
  const { content } = options;
  const count = options.walkers ?? SHOP_DEFAULTS.walkers;
  const zoneId = pickScenarioZone(content);
  const zone = content.zones[zoneId];
  if (!zone) throw new ScenarioError(`unknown zone ${zoneId}`);
  // Who walks (M6.5) has no home to come back to.
  const homes = zone.npcs.filter(
    ({ npc, route }) => !route && content.npcs[npc]?.shop !== undefined,
  );
  if (homes.length === 0) throw new ScenarioError(`zone ${zoneId} has no NPC with a shop`);
  const classIds = Object.keys(content.classes).sort();
  const { items } = content;
  const rules = content.balance.shop;
  const bagSlots = content.balance.inventory.slots;
  const { talk_range_m: talkRange, approach_max_m: approachMax } = content.balance.npc;

  const rng = createRng(options.seed ^ SCENARIO_SEED_SALT ^ SHOP_SEED_SALT);
  const grid = scenarioGrid(content, zoneId);
  const startNear = (npc: NpcPlacement): { x: number; z: number } => {
    const { min, max } = SHOP_DEFAULTS.startRingM;
    // Not on the other side of a palisade: the way round is longer than a click walks.
    const near = cellsWithin(grid, npc.x, npc.z, 2 * max);
    for (let attempt = 0; attempt < 200; attempt++) {
      const dx = rng.float(-max, max);
      const dz = rng.float(-max, max);
      const distance = Math.hypot(dx, dz);
      const cell = cellIndexAt(grid, npc.x + dx, npc.z + dz);
      if (distance >= min && distance <= max && near.has(cell)) {
        return { x: npc.x + dx, z: npc.z + dz };
      }
    }
    return { x: npc.x, z: npc.z };
  };
  const stockOf = (shopId: string): Item[] =>
    (content.shops[shopId]?.stock ?? []).flatMap((ware) => items[ware.item] ?? []);

  const traders: Trader[] = Array.from({ length: count }, (_, index) => {
    const npc = homes[index % homes.length] as NpcPlacement;
    const shopId = content.npcs[npc.npc]?.shop as string;
    return {
      index,
      characterId: `trader-${index}`,
      // Every shop sees both classes.
      classId: classIds[(index + Math.floor(index / homes.length)) % classIds.length] as string,
      npc,
      shopId,
      level: Math.min(
        content.balance.xp_curve.max_level,
        Math.max(1, ...stockOf(shopId).map((item) => item.req_level)),
      ),
      start: startNear(npc),
      phase: 'home',
      nextTick: 2 + (index % SHOP_DEFAULTS.decisionTicks),
      until: 0,
      visits: 0,
      sold: false,
      tookBack: false,
      bought: 0,
      seq: 0,
    };
  });

  /** Starter kit, some junk and a purse for the dearest ware of the home shop. */
  const firstInventory = (trader: Trader): InventorySnapshot => {
    const kit = starterInventory(content, trader.classId, trader.index);
    const rows: InventoryItem[] = [...(kit?.items ?? [])];
    const used = new Set(rows.map((row) => row.slot));
    const junk = Object.values(items)
      .filter((item) => isJunk(item) && item.stackable && item.price > 0)
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    let slot = 0;
    for (let n = 0; n < Math.min(3, junk.length); n++) {
      while (used.has(`bag:${slot}`)) slot++;
      if (slot >= bagSlots) break;
      used.add(`bag:${slot}`);
      rows.push({
        slot: `bag:${slot}`,
        instanceId: `00000000-0000-4000-a000-${String(trader.index * 100 + n).padStart(12, '0')}`,
        itemId: (junk[(trader.index + n) % junk.length] as Item).id,
        qty: 3 + n,
      });
    }
    const dearest = Math.max(0, ...stockOf(trader.shopId).map((item) => item.price));
    return { revision: 1, currency: 100 + 2 * dearest, items: rows };
  };

  const populate = populateTracker(zoneId);
  let service: AutoCommitInventory | undefined;
  const holder = { get: (): AutoCommitInventory | undefined => service };
  const spawnFailures: Record<string, number> = {};
  let spawned = 0;
  const opened = new Set<string>();
  const stats: ShopStats = {
    shops: homes.length,
    shopsWithCustomers: new Set(traders.map((trader) => trader.shopId)).size,
    shopsOpened: 0,
    talks: 0,
    trades: { buy: 0, sell: 0, buyback: 0 },
    soldLines: 0,
    goldPaid: 0,
    goldEarned: 0,
    rejected: {},
    approachFailed: {},
    closed: {},
    returns: 0,
    equips: 0,
    kills: 0,
    deaths: 0,
  };

  const spawn = (sim: Simulation, trader: Trader, at: { x: number; z: number }): void => {
    const payload: SpawnPayload = {
      characterId: trader.characterId,
      name: `Kupec ${trader.index}`,
      classId: trader.classId,
      zoneId,
      position: { ...at, heading: 0 },
      progress: { level: trader.level, xp: 0, sp: 0 },
      inventory: service?.snapshotOf(trader.characterId) ?? firstInventory(trader),
    };
    sim.enqueue({ type: PRESENCE_COMMANDS.spawn, actor: null, payload });
  };

  const begin = (trader: Trader, phase: Phase, until = 0): void => {
    trader.phase = phase;
    trader.until = until;
  };

  /** Fights near mobs of its level; true while the hunt goes on. */
  const hunt = (sim: Simulation, entity: EntityId, trader: Trader, tick: number): boolean => {
    if (tick >= trader.until) return false;
    const { world } = sim;
    const own = world.require(entity, Position);
    const mob = nearestLivingMob(world, zoneId, own.x, own.z);
    if (!mob || mob.distance > SHOP_DEFAULTS.huntRadiusM) return false;
    const template = content.mobs[world.require(mob.entity, Mob).templateId];
    if (!template || template.level > trader.level + 1 || template.rank === 'rare') return false;
    if (mob.distance <= content.balance.combat.max_target_distance_m) {
      sim.enqueue({
        type: COMBAT_COMMANDS.attack,
        actor: entity,
        payload: { entityId: mob.entity, seq: ++trader.seq },
      });
    } else if (!isMoving(world, entity)) {
      sim.enqueue({
        type: MOVEMENT_COMMANDS.moveTo,
        actor: entity,
        payload: { x: (own.x + mob.x) / 2, z: (own.z + mob.z) / 2, seq: ++trader.seq },
      });
    }
    return true;
  };

  /** Walks into the reach of the trader and talks. */
  const goHome = (sim: Simulation, entity: EntityId, trader: Trader): void => {
    const { world } = sim;
    if (npcSessionOf(world, entity)?.npcId === trader.npc.npc) {
      begin(trader, 'trade');
      trader.sold = false;
      trader.tookBack = false;
      trader.bought = 0;
      return;
    }
    if (world.has(entity, NpcApproach)) return;
    const own = world.require(entity, Position);
    const distance = Math.hypot(own.x - trader.npc.x, own.z - trader.npc.z);
    if (isInCombat(sim, entity)) {
      // Something followed it: finish the fight, or wait until the combat is over.
      const mob = nearestLivingMob(world, zoneId, own.x, own.z);
      if (mob && mob.distance < 12) {
        sim.enqueue({
          type: COMBAT_COMMANDS.attack,
          actor: entity,
          payload: { entityId: mob.entity, seq: ++trader.seq },
        });
      }
      return;
    }
    if (distance <= approachMax * 0.75 || distance <= talkRange) {
      sim.enqueue({
        type: NPC_COMMANDS.interact,
        actor: entity,
        payload: { npcId: trader.npc.npc, seq: ++trader.seq },
      });
      return;
    }
    if (isMoving(world, entity)) return;
    const k = Math.min(1, 60 / distance);
    sim.enqueue({
      type: MOVEMENT_COMMANDS.moveTo,
      actor: entity,
      payload: {
        x: own.x + (trader.npc.x - own.x) * k,
        z: own.z + (trader.npc.z - own.z) * k,
        seq: ++trader.seq,
      },
    });
  };

  /** The best ware for this character that it can pay and does not wear yet. */
  const upgradeFor = (
    snapshot: InventorySnapshot,
    trader: Trader,
    level: number,
  ): Item | undefined => {
    const shop = content.shops[trader.shopId];
    if (!shop) return undefined;
    const held = (slot: string): number =>
      Math.max(
        0,
        ...snapshot.items
          .filter((row) => items[row.itemId]?.slot === slot)
          .map((row) => score(items[row.itemId])),
      );
    return stockOf(trader.shopId)
      .filter(
        (item) =>
          item.slot !== undefined &&
          item.req_level <= level &&
          (!item.classes || (item.classes as readonly string[]).includes(trader.classId)) &&
          buyUnitPrice(item, shop) <= snapshot.currency &&
          score(item) > held(item.slot),
      )
      .sort((a, b) => score(b) - score(a) || (a.id < b.id ? -1 : 1))[0];
  };

  /** One step of the visit; false when the character is done. */
  const visit = (sim: Simulation, entity: EntityId, trader: Trader): boolean => {
    const { world } = sim;
    const npcId = trader.npc.npc;
    const session = npcSessionOf(world, entity);
    if (!session) return false;
    if (!session.shop) {
      const view = dialogueViewOf({ ...sim, tickMs: sim.tickMs }, entity);
      const option = view?.options.find((candidate) => candidate.kind === 'shop');
      if (!view || !option) return false;
      sim.enqueue({
        type: NPC_COMMANDS.choose,
        actor: entity,
        payload: { npcId, node: view.node, option: option.id },
      });
      return true;
    }
    const snapshot = inventorySnapshotOf(world, entity);
    if (!snapshot) return false;
    const level = world.get(entity, Level)?.level ?? 1;
    const bag = snapshot.items.filter((row) => isBagSlotKey(row.slot, bagSlots));
    const worn = (slot: string): number =>
      score(items[snapshot.items.find((row) => row.slot === `equip:${slot}`)?.itemId ?? '']);
    const wearable = (item: Item): boolean =>
      item.slot !== undefined &&
      item.req_level <= level &&
      (!item.classes || (item.classes as readonly string[]).includes(trader.classId)) &&
      score(item) > worn(item.slot);

    const better = bag.find((row) => {
      const item = items[row.itemId];
      return item !== undefined && wearable(item);
    });
    if (better) {
      sim.enqueue({
        type: INVENTORY_COMMANDS.equip,
        actor: entity,
        payload: { instanceId: better.instanceId },
      });
      return true;
    }

    if (!trader.sold) {
      trader.sold = true;
      const unwanted = bag.filter((row) => {
        const item = items[row.itemId];
        return item && sellUnitPrice(item, rules) > 0 && item.type !== 'consumable';
      });
      const spare = bag.find((row) => sellUnitPrice(items[row.itemId] as Item, rules) > 0);
      const rows =
        unwanted.length > 0 ? unwanted.slice(0, 40) : spare ? [{ ...spare, qty: 1 }] : [];
      const total = sellTotal(
        rows.map((row) => ({
          unit: sellUnitPrice(items[row.itemId] as Item, rules),
          qty: row.qty,
        })),
      );
      if (rows.length > 0 && total !== null) {
        const lines = rows.map(({ instanceId, qty }) => ({ instanceId, qty }));
        sim.enqueue({ type: SHOP_COMMANDS.sell, actor: entity, payload: { npcId, lines, total } });
        if (trader.index % SHOP_DEFAULTS.dropEvery === 0 && trader.visits % 2 === 0) {
          // The connection is gone in the same tick; the sale commits without its owner.
          sim.enqueue({
            type: PRESENCE_COMMANDS.despawn,
            actor: null,
            payload: { characterId: trader.characterId, reason: 'leave' },
          });
          begin(trader, 'away', sim.clock.tick + SHOP_DEFAULTS.awayTicks);
        }
        return true;
      }
    }

    if (!trader.tookBack) {
      trader.tookBack = true;
      const entry = buybackOf(world, trader.characterId)[0];
      if (entry && trader.index % 2 === trader.visits % 2 && entry.price <= snapshot.currency) {
        const payload = { npcId, entryId: entry.entryId };
        // A double click: exactly one may succeed.
        sim.enqueue({ type: SHOP_COMMANDS.buyback, actor: entity, payload });
        sim.enqueue({ type: SHOP_COMMANDS.buyback, actor: entity, payload });
        return true;
      }
    }

    const shop = content.shops[trader.shopId];
    if (!shop || trader.bought >= 3) return false;
    trader.bought++;
    const buy = (item: Item, qty: number): boolean => {
      sim.enqueue({
        type: SHOP_COMMANDS.buy,
        actor: entity,
        payload: { npcId, itemId: item.id, qty, total: buyUnitPrice(item, shop) * qty },
      });
      return true;
    };
    const upgrade = upgradeFor(snapshot, trader, level);
    if (upgrade) return buy(upgrade, 1);
    const draught = stockOf(trader.shopId).find(
      (item) => item.use?.kind === 'restore_hp' && item.req_level <= level,
    );
    const carried = bag
      .filter((row) => items[row.itemId]?.use?.kind === 'restore_hp')
      .reduce((sum, row) => sum + row.qty, 0);
    const want = SHOP_DEFAULTS.draughts - carried;
    if (!draught || want <= 0) return false;
    // Too poor for all of them: ask for one, which may be refused (`not_enough_gold`).
    const affordable = Math.floor(snapshot.currency / buyUnitPrice(draught, shop));
    return buy(draught, Math.max(1, Math.min(want, affordable)));
  };

  /** Ends the visit: a word, or just walking off. */
  const leaveShop = (sim: Simulation, entity: EntityId, trader: Trader, tick: number): void => {
    trader.visits++;
    if (npcSessionOf(sim.world, entity)) {
      if (trader.visits % 2 === 0) {
        sim.enqueue({ type: NPC_COMMANDS.close, actor: entity, payload: {} });
      } else {
        const { x, z } = trader.start;
        sim.enqueue({
          type: MOVEMENT_COMMANDS.moveTo,
          actor: entity,
          payload: { x, z, seq: ++trader.seq },
        });
      }
    }
    begin(trader, 'hunt', tick + SHOP_DEFAULTS.huntTicks);
    trader.nextTick = tick + 30;
  };

  return {
    name: 'shop',
    invariants: [
      ...scenarioInvariants(content),
      ...createInventoryInvariants(holder),
      ...createShopInvariants(content, holder),
    ],

    beforeTick(sim, tick) {
      if (tick === 1) {
        service = autoCommitInventory(sim, { delayTicks: SHOP_DEFAULTS.commitDelayTicks });
        populate.enqueue(sim);
        for (const trader of traders) spawn(sim, trader, trader.start);
        return;
      }
      for (const trader of traders) {
        if (tick < trader.nextTick) continue;
        trader.nextTick = tick + SHOP_DEFAULTS.decisionTicks;
        const entity = findPlayerEntity(sim.world, trader.characterId);
        if (trader.phase === 'away') {
          if (tick < trader.until || entity !== undefined) continue;
          stats.returns++;
          spawn(sim, trader, { x: trader.npc.x + 1, z: trader.npc.z });
          trader.visits++;
          begin(trader, 'home');
          continue;
        }
        if (entity === undefined) continue;
        if (sim.world.has(entity, Dead)) {
          // Back to life far away: somebody brings the character home.
          sim.enqueue({ type: VITALS_COMMANDS.respawn, actor: entity, payload: {} });
          sim.enqueue({
            type: GM_COMMANDS.teleport,
            actor: null,
            payload: { entity, ...trader.start },
          });
          begin(trader, 'home');
          continue;
        }
        if (trader.phase === 'hunt' && !hunt(sim, entity, trader, tick)) begin(trader, 'home');
        if (trader.phase === 'home') goHome(sim, entity, trader);
        if (trader.phase === 'trade') {
          if (isInventoryBusy(sim.world, entity)) continue;
          if (!visit(sim, entity, trader)) leaveShop(sim, entity, trader, tick);
        }
      }
    },

    afterTick(sim, report) {
      populate.observe(report);
      for (const { command, result } of report.commands) {
        if (command.type === PRESENCE_COMMANDS.spawn) {
          if (result.ok) spawned++;
          else bump(spawnFailures, result.reason);
        }
      }
      for (const event of report.events) {
        switch (event.type) {
          case 'npc.talked':
            stats.talks++;
            break;
          case 'npc.shop_opened':
            opened.add(event.payload.shopId);
            break;
          case 'npc.closed':
            bump(stats.closed, event.payload.reason);
            break;
          case 'npc.approach_failed':
            bump(stats.approachFailed, event.payload.reason);
            break;
          case 'shop.rejected':
            bump(stats.rejected, event.payload.reason);
            break;
          case 'inventory.committed': {
            const { mutation } = event.payload;
            if (mutation.reason === 'equip') stats.equips++;
            if (!mutation.shop) break;
            stats.trades[mutation.shop.kind]++;
            stats.soldLines += mutation.shop.lines?.length ?? 0;
            const delta = mutation.ops.find((op) => op.op === 'currency')?.delta ?? 0;
            if (delta > 0) stats.goldEarned += delta;
            else stats.goldPaid -= delta;
            break;
          }
          case 'spawn.mob_killed': {
            const { killer } = event.payload;
            if (killer !== null && sim.world.exists(killer) && sim.world.has(killer, Player)) {
              stats.kills++;
            }
            break;
          }
          case 'vitals.died':
            if (sim.world.has(event.payload.entity, Player)) stats.deaths++;
            break;
          default:
            break;
        }
      }
    },

    summary: () => ({
      scenario: 'shop',
      zoneId,
      ...(populate.outcome !== undefined ? { populate: populate.outcome } : {}),
      walkers: count,
      spawned: spawned - stats.returns,
      spawnFailures: { ...spawnFailures },
      shop: {
        ...stats,
        shopsOpened: opened.size,
        trades: { ...stats.trades },
        rejected: { ...stats.rejected },
        approachFailed: { ...stats.approachFailed },
        closed: { ...stats.closed },
      },
    }),
  };
}

/** One line of trade statistics for the CLI. */
export function formatShopStats(stats: ShopStats): string {
  const reasons = (record: Readonly<Record<string, number>>): string =>
    Object.entries(record)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([reason, n]) => `${reason} ${n}`)
      .join(', ') || 'none';
  const { trades } = stats;
  return (
    `shops opened ${stats.shopsOpened}/${stats.shops}, talks ${stats.talks}, bought ${trades.buy}, ` +
    `sold ${trades.sell} (${stats.soldLines} lines), bought back ${trades.buyback}, ` +
    `gold earned ${stats.goldEarned}, paid ${stats.goldPaid}, ` +
    `equips ${stats.equips}, returns ${stats.returns}, kills ${stats.kills}, deaths ${stats.deaths}; ` +
    `refused (${reasons(stats.rejected)}), closed (${reasons(stats.closed)}), ` +
    `walks failed (${reasons(stats.approachFailed)})`
  );
}

/**
 * The run fails when a kind of trade never committed, a shop with customers never opened, or a
 * transaction failed (the fake DB never fails on its own).
 */
export function evaluateShop(stats: ShopStats): string[] {
  const problems: string[] = [];
  for (const kind of ['buy', 'sell', 'buyback'] as const) {
    if (stats.trades[kind] === 0) problems.push(`no trade of the kind "${kind}" was committed`);
  }
  if (stats.shopsOpened < stats.shopsWithCustomers) {
    problems.push(`only ${stats.shopsOpened} of ${stats.shopsWithCustomers} shops ever opened`);
  }
  const failed = stats.rejected['failed'] ?? 0;
  if (failed > 0) problems.push(`${failed} trades failed in the DB`);
  return problems;
}
