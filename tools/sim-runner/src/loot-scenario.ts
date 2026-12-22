/**
 * sim-runner scenario `loot` (docs/milestones/M5.md §7): the combat scenario whose fighters start
 * with their class starter kit and also look after their loot. Inventory mutations are committed
 * through the fake InventoryService `autoCommitInventory` (in-memory DB + ledger), so the
 * no-duplication invariants (`createInventoryInvariants`) can compare ledger, DB and sim view.
 * A fighter that is not attacking and has no mutation pending does at most one inventory action
 * per decision, in this priority: drink a healing draught below 50 % HP, equip a better item,
 * destroy the cheapest material when the bag is full, pick up the nearest drop it may take.
 * M4.10 (ADR 0035, docs/milestones/M4.10.md §4.6): every fighter keeps the automatic pickup on
 * (default) and never sends `loot.pickup_nearest`, except every `manualEvery`-th fighter (fighter
 * index 0, 3, 6, …), which switches it off with `loot.set_auto {on: false}` and keeps the manual
 * logic, so both paths run; the summary counts `autoPickups` and `manualPickups`.
 * Deterministic: decisions only read the sim state (no randomness of its own).
 */
import type { ContentBundle, Item } from '@ronnage/content-schema';
import {
  applyInventoryOps,
  isBagSlotKey,
  planStarterKit,
  type InventoryItem,
  type InventorySnapshot,
} from '@ronnage/shared';
import {
  AutoAttack,
  Dead,
  findPlayerEntity,
  Health,
  INVENTORY_COMMANDS,
  inventorySnapshotOf,
  isInventoryBusy,
  Level,
  LOOT_COMMANDS,
  LootApproach,
  mayPickUp,
  Player,
  Position,
  useCooldownLeftMs,
  Loot,
  type DestroyPayload,
  type EntityId,
  type EquipPayload,
  type PickupNearestPayload,
  type SetAutoLootPayload,
  type Simulation,
  type SpawnInventory,
  type UsePayload,
} from '@ronnage/sim';
import { autoCommitInventory, type AutoCommitInventory } from '@ronnage/sim/testing';
import { COMBAT_DEFAULTS, createCombatScenario } from './combat-scenario';
import { createInventoryInvariants } from './invariants';
import type { LootStats, Scenario, WalkersOptions } from './scenario';

export const LOOT_DEFAULTS = {
  /** A fighter considers an inventory action every this many ticks. */
  decisionTicks: 5,
  /** Drink a healing draught below this share of max HP. */
  drinkBelowHpPct: 0.5,
  /** M4.10: every this many-th fighter (fighter index % n === 0) loots by hand (auto pickup off). */
  manualEvery: 3,
} as const;

/** Instance ids of the starter kits (distinct from the fake service's `…-8000-…` ids). */
function kitInstanceId(walker: number, opIndex: number): string {
  return `00000000-0000-4000-9000-${String(walker * 100 + opIndex).padStart(12, '0')}`;
}

/** The class starter kit of walker `index` as a spawn inventory (revision 1, like the DB load). */
export function starterInventory(
  content: ContentBundle,
  classId: string,
  index: number,
): SpawnInventory | undefined {
  const cls = content.classes[classId];
  if (!cls) return undefined;
  const rules = {
    bagSlots: content.balance.inventory.slots,
    maxStack: content.balance.inventory.max_stack,
  };
  const ops = planStarterKit(cls.starting_items, content.items, classId, rules);
  if (ops.length === 0) return undefined;
  const empty: InventorySnapshot = { revision: 0, currency: 0, items: [] };
  const result = applyInventoryOps(empty, ops, {
    bagSlots: rules.bagSlots,
    maxStackOf: (itemId) => (content.items[itemId]?.stackable ? rules.maxStack : 1),
    newInstanceId: (opIndex) => kitInstanceId(index, opIndex),
  });
  return result.ok ? result.snapshot : undefined;
}

/** Sum of an item's stat bonuses (the scenario's "better item" score). */
function score(item: Item | undefined): number {
  const stats = item?.stats;
  if (!stats) return 0;
  return (
    (stats.patk ?? 0) +
    (stats.pdef ?? 0) +
    (stats.matk ?? 0) +
    (stats.mdef ?? 0) +
    (stats.max_hp ?? 0) / 10 +
    (stats.max_mp ?? 0) / 10 +
    (stats.atk_speed_pct ?? 0) / 5
  );
}

interface Fighter {
  readonly characterId: string;
  nextTick: number;
  seq: number;
  /** M4.10: loots by hand (`loot.set_auto {on: false}`, then `loot.pickup_nearest`). */
  readonly manual: boolean;
  /** The entity the `set_auto {on: false}` went to (sent again for a new entity). */
  manualSentTo: EntityId | null;
}

const bump = (record: Record<string, number>, key: string): void => {
  record[key] = (record[key] ?? 0) + 1;
};

export function createLootScenario(options: WalkersOptions): Scenario {
  const { content } = options;
  const count = options.walkers ?? 50;
  const every = COMBAT_DEFAULTS.fighterEvery;
  const isFighter = (index: number): boolean => index % every === every - 1;
  const combat = createCombatScenario(options, {
    inventory: (index, classId) =>
      isFighter(index) ? starterInventory(content, classId, index) : undefined,
  });
  const fighters: Fighter[] = [];
  for (let i = 0; i < count; i++) {
    if (isFighter(i)) {
      fighters.push({
        characterId: `walker-${i}`,
        nextTick: 2 + (i % 5),
        seq: 2_000_000,
        manual: fighters.length % LOOT_DEFAULTS.manualEvery === 0,
        manualSentTo: null,
      });
    }
  }
  const items = content.items;
  const bagSlots = content.balance.inventory.slots;
  const rareTemplates = new Set<string>(
    Object.values(content.mobs)
      .filter((mob) => mob.rank === 'rare')
      .map((mob) => mob.id),
  );
  const stats: LootStats = {
    drops: 0,
    pickups: 0,
    autoPickups: 0,
    manualPickups: 0,
    manualFighters: fighters.filter((f) => f.manual).length,
    pickupRequests: { issued: 0, accepted: 0, rejected: {} },
    pickupFailures: {},
    removed: {},
    equips: 0,
    uses: 0,
    destroys: 0,
    rareSpawns: 0,
    commits: 0,
    commitFailures: {},
  };
  let service: AutoCommitInventory | undefined;
  const holder = { get: (): AutoCommitInventory | undefined => service };
  const fighterEntities = new Set<EntityId>();

  /** The inventory action of one fighter now, or null. */
  const decide = (
    sim: Simulation,
    entity: EntityId,
    fighter: Fighter,
  ): { type: string; payload: unknown } | null => {
    const { world } = sim;
    const snapshot = inventorySnapshotOf(world, entity);
    if (!snapshot) return null;
    const bag = snapshot.items.filter((item) => isBagSlotKey(item.slot, bagSlots));
    // 1. drink below 50 % HP
    const health = world.get(entity, Health);
    if (
      health &&
      health.hp < health.maxHp * LOOT_DEFAULTS.drinkBelowHpPct &&
      useCooldownLeftMs(sim, entity) === 0
    ) {
      const draught = bag.find((item) => items[item.itemId]?.use?.kind === 'restore_hp');
      if (draught) {
        const payload: UsePayload = { instanceId: draught.instanceId };
        return { type: INVENTORY_COMMANDS.use, payload };
      }
    }
    // 2. equip a better item the fighter may wear
    const classId = world.get(entity, Player)?.classId ?? '';
    const level = world.get(entity, Level)?.level ?? 1;
    const worn = (slot: string): InventoryItem | undefined =>
      snapshot.items.find((item) => item.slot === `equip:${slot}`);
    for (const item of bag) {
      const template = items[item.itemId];
      if (!template?.slot || template.req_level > level) continue;
      if (template.classes && !(template.classes as readonly string[]).includes(classId)) continue;
      const current = worn(template.slot);
      if (current && score(items[current.itemId]) >= score(template)) continue;
      const payload: EquipPayload = { instanceId: item.instanceId };
      return { type: INVENTORY_COMMANDS.equip, payload };
    }
    // 3. bag full: destroy the cheapest material
    if (bag.length >= bagSlots) {
      const junk = bag
        .filter((item) => items[item.itemId]?.type === 'material')
        .sort((a, b) => (items[a.itemId]?.price ?? 0) - (items[b.itemId]?.price ?? 0))[0];
      if (junk) {
        const payload: DestroyPayload = { instanceId: junk.instanceId };
        return { type: INVENTORY_COMMANDS.destroy, payload };
      }
    }
    // 4. pick up the nearest drop the fighter may take (walks there when needed); M4.10: only
    // the manual fighters, the others leave it to the automatic pickup.
    if (!fighter.manual) return null;
    const own = world.get(entity, Position);
    if (!own) return null;
    const radius = content.balance.loot.nearest_radius_m;
    const nearby = world.query(Loot, Position).some((loot) => {
      const drop = world.require(loot, Loot);
      if (drop.claimMutationId !== null) return false;
      if (!mayPickUp(drop, fighter.characterId, sim.clock.nowMs)) return false;
      const p = world.require(loot, Position);
      return Math.hypot(p.x - own.x, p.z - own.z) <= radius;
    });
    if (!nearby) return null;
    fighter.seq = (fighter.seq + 1) >>> 0;
    const payload: PickupNearestPayload = { seq: fighter.seq };
    return { type: LOOT_COMMANDS.pickupNearest, payload };
  };

  return {
    name: 'loot',
    invariants: [...combat.invariants, ...createInventoryInvariants(holder)],

    beforeTick(sim, tick) {
      if (tick === 1 && !service) service = autoCommitInventory(sim);
      combat.beforeTick(sim, tick);
      if (tick === 1) return;
      for (const fighter of fighters) {
        // M4.10: a manual fighter switches the automatic pickup off once per entity (allowed
        // while dead), before any decision.
        if (fighter.manual) {
          const current = findPlayerEntity(sim.world, fighter.characterId);
          if (current !== undefined && fighter.manualSentTo !== current) {
            fighter.manualSentTo = current;
            const payload: SetAutoLootPayload = { on: false };
            sim.enqueue({ type: LOOT_COMMANDS.setAuto, actor: current, payload });
          }
        }
        if (tick < fighter.nextTick) continue;
        fighter.nextTick = tick + LOOT_DEFAULTS.decisionTicks;
        const entity = findPlayerEntity(sim.world, fighter.characterId);
        if (entity === undefined) continue;
        fighterEntities.add(entity);
        const { world } = sim;
        if (world.has(entity, Dead) || isInventoryBusy(world, entity)) continue;
        if (world.has(entity, AutoAttack) || world.has(entity, LootApproach)) continue;
        const action = decide(sim, entity, fighter);
        if (action) sim.enqueue({ type: action.type, actor: entity, payload: action.payload });
      }
    },

    afterTick(sim, report) {
      combat.afterTick(sim, report);
      for (const { command, result } of report.commands) {
        if (command.actor === null || !fighterEntities.has(command.actor)) continue;
        if (command.type !== LOOT_COMMANDS.pickupNearest) continue;
        stats.pickupRequests.issued++;
        if (result.ok) stats.pickupRequests.accepted++;
        else bump(stats.pickupRequests.rejected, result.reason);
      }
      for (const event of report.events) {
        switch (event.type) {
          case 'loot.dropped':
            stats.drops++;
            break;
          case 'loot.picked_up':
            stats.pickups++;
            if (event.payload.auto === true) stats.autoPickups++;
            else stats.manualPickups++;
            break;
          case 'loot.pickup_failed':
            bump(stats.pickupFailures, event.payload.reason);
            break;
          case 'loot.removed':
            bump(stats.removed, event.payload.reason);
            break;
          case 'inventory.committed':
            stats.commits++;
            if (event.payload.applied) {
              if (event.payload.mutation.reason === 'equip') stats.equips++;
              if (event.payload.mutation.reason === 'use') stats.uses++;
              if (event.payload.mutation.reason === 'destroy') stats.destroys++;
            }
            break;
          case 'inventory.mutation_failed':
            bump(stats.commitFailures, event.payload.reason);
            break;
          case 'spawn.mob_spawned':
            if (rareTemplates.has(event.payload.templateId)) stats.rareSpawns++;
            break;
          default:
            break;
        }
      }
    },

    summary: () => ({
      ...combat.summary(),
      scenario: 'loot',
      loot: {
        ...stats,
        pickupRequests: {
          ...stats.pickupRequests,
          rejected: { ...stats.pickupRequests.rejected },
        },
        pickupFailures: { ...stats.pickupFailures },
        removed: { ...stats.removed },
        commitFailures: { ...stats.commitFailures },
      },
    }),
  };
}

/** One line of loot statistics for the CLI. */
export function formatLootStats(stats: LootStats): string {
  const reasons = (record: Record<string, number>): string => {
    const entries = Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return entries.length === 0 ? '' : ` (${entries.map(([r, n]) => `${r} ${n}`).join(', ')})`;
  };
  const { pickupRequests: requests } = stats;
  return (
    `drops ${stats.drops}, pickups ${stats.pickups} (auto ${stats.autoPickups}, manual ` +
    `${stats.manualPickups} by ${stats.manualFighters} manual fighters), pickup requests ${requests.issued} ` +
    `(accepted ${requests.accepted}${reasons(requests.rejected)}), pickup failures` +
    `${reasons(stats.pickupFailures) || ' 0'}, removed${reasons(stats.removed) || ' 0'}, ` +
    `equips ${stats.equips}, uses ${stats.uses}, destroys ${stats.destroys}, ` +
    `commits ${stats.commits}${reasons(stats.commitFailures)}, rare spawns ${stats.rareSpawns}`
  );
}

export type LootVerdict =
  | { status: 'ok' | 'fail'; autoPickups: number; manualPickups: number }
  | { status: 'skipped'; reason: string };

/**
 * M4.10 (docs/milestones/M4.10.md §4.6): the `loot` run fails when drops fell but either the
 * automatic or the manual pickup never committed one (a broken `loot.auto_pickup` or manual path);
 * skipped when nothing dropped (too few ticks) or there is no manual fighter.
 */
export function evaluateLoot(stats: LootStats): LootVerdict {
  if (stats.drops === 0) return { status: 'skipped', reason: 'no drops fell' };
  if (stats.manualFighters === 0) return { status: 'skipped', reason: 'no manual fighter' };
  return {
    status: stats.autoPickups > 0 && stats.manualPickups > 0 ? 'ok' : 'fail',
    autoPickups: stats.autoPickups,
    manualPickups: stats.manualPickups,
  };
}
