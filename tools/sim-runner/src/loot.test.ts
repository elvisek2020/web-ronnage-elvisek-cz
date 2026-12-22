/**
 * Tests of the sim-runner scenario `loot` and the M5 inventory invariants (docs/milestones/M5.md
 * §7, §12.2): fighters kill mobs with a drop table, pick their drops up through the fake
 * InventoryService, and the ledger / DB / sim view never disagree. Test content only.
 */
import type { ContentBundle, Item } from '@ronnage/content-schema';
import {
  GAME_MODULES,
  InZone,
  Inventory,
  Loot,
  LOOT_COMMANDS,
  Position,
  PRESENCE_COMMANDS,
  findPlayerEntity,
  type EntityId,
  type Simulation,
  type TickReport,
} from '@ronnage/sim';
import { autoCommitInventory, createTestSimulation } from '@ronnage/sim/testing';
import { describe, expect, it } from 'vitest';
import { DEFAULT_INVARIANTS, runSimulation } from './index';
import { createInventoryInvariants, MAX_CLAIM_AGE_TICKS } from './invariants';
import { createLootScenario, formatLootStats, starterInventory } from './loot-scenario';
import { OPEN_ZONE, TEST_CLASS, testContent } from './testing';

function item(partial: Partial<Item> & Pick<Item, 'id' | 'type'>): Item {
  return {
    name_key: `${partial.id}.name`,
    grade: 'none',
    rarity: 'common',
    icon: 'junk',
    req_level: 1,
    price: 1,
    stackable: false,
    enchantable: false,
    ...partial,
  };
}

const ITEMS: Record<string, Item> = Object.fromEntries(
  [
    item({ id: 'item.test_club', type: 'weapon', slot: 'right_hand', stats: { patk: 3 } }),
    item({ id: 'item.test_axe', type: 'weapon', slot: 'right_hand', stats: { patk: 6 } }),
    item({
      id: 'item.test_draught',
      type: 'consumable',
      use: { kind: 'restore_hp', amount: 30 },
      stackable: true,
    }),
    item({ id: 'item.test_fur', type: 'material', stackable: true }),
  ].map((i) => [i.id, i]),
);

function lootContent(): ContentBundle {
  const base = testContent();
  return {
    ...base,
    items: ITEMS,
    classes: {
      [TEST_CLASS.id]: {
        ...TEST_CLASS,
        starting_items: ['item.test_club', 'item.test_draught', 'item.test_draught'],
      },
    },
    mobs: {
      'mob.test_wolf': {
        id: 'mob.test_wolf',
        name_key: 'mob.test_wolf.name',
        level: 1,
        rank: 'normal',
        drop_table: 'drop.test_wolf',
        appearance: { model: 'wolf', color: '#808080', scale: 1 },
        stats: {
          hp: 12,
          mp: 0,
          patk: 4,
          pdef: 0,
          matk: 0,
          mdef: 0,
          atk_speed: 1,
          move_speed: 4,
          attack_range: 1.5,
        },
        ai: { type: 'passive', aggro_range: 0, leash_range: 20 },
        skills: [],
        xp: 5,
        sp: 1,
        respawn_s: 3,
      },
    },
    drop_tables: {
      'drop.test_wolf': {
        id: 'drop.test_wolf',
        currency: { min: 1, max: 4, chance: 0.8 },
        groups: [
          { chance: 0.6, items: [{ item: 'item.test_fur', min: 1, max: 2, weight: 1 }] },
          { chance: 0.2, items: [{ item: 'item.test_axe', min: 1, max: 1, weight: 1 }] },
        ],
      },
    },
    zones: {
      ...base.zones,
      [OPEN_ZONE.id]: {
        ...OPEN_ZONE,
        spawns: [{ mob: 'mob.test_wolf', count: 6, center: { x: 100, z: 100 }, radius: 6 }],
      },
    },
  };
}

function runLoot(ticks: number) {
  const content = lootContent();
  const scenario = createLootScenario({ content, seed: 42, walkers: 4 });
  const result = runSimulation({
    ticks,
    seed: 42,
    tickMs: 100,
    content,
    modules: GAME_MODULES,
    invariants: [...DEFAULT_INVARIANTS, ...scenario.invariants],
    beforeTick: (sim, tick) => scenario.beforeTick(sim, tick),
    afterTick: (sim, report) => scenario.afterTick(sim, report),
  });
  return { result, summary: scenario.summary() };
}

describe('scenario loot', () => {
  it('fighters kill, pick up, equip and keep ledger, DB and sim view equal', () => {
    const { result, summary } = runLoot(1500);
    expect(result.violations).toEqual([]);
    const loot = summary.loot;
    expect(summary.scenario).toBe('loot');
    expect(loot?.drops).toBeGreaterThan(5);
    expect(loot?.pickups).toBeGreaterThan(5);
    expect(loot?.commits).toBeGreaterThanOrEqual(loot?.pickups ?? 0);
    expect(formatLootStats(loot ?? ({} as never))).toContain('pickups');
  });

  it('is deterministic (same digest for the same seed)', () => {
    expect(runLoot(400).result.digest).toBe(runLoot(400).result.digest);
  });

  it('gives fighters their class starter kit (equipment on the paper doll)', () => {
    const kit = starterInventory(lootContent(), TEST_CLASS.id, 1);
    expect(kit?.revision).toBe(1);
    expect(kit?.items.map((i) => [i.slot, i.itemId, i.qty])).toEqual([
      ['bag:0', 'item.test_draught', 2],
      ['equip:right_hand', 'item.test_club', 1],
    ]);
  });
});

describe('createInventoryInvariants', () => {
  const REPORT: TickReport = { tick: 1, nowMs: 100, commands: [], events: [] };

  function setup() {
    const content = lootContent();
    const sim = createTestSimulation({ modules: GAME_MODULES, content });
    const db = autoCommitInventory(sim);
    const invariants = createInventoryInvariants({ get: () => db });
    const byId = (id: string) => {
      const found = invariants.find((i) => i.id === id);
      if (!found) throw new Error(id);
      return found;
    };
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        characterId: 'char-a',
        name: 'char-a',
        classId: TEST_CLASS.id,
        zoneId: OPEN_ZONE.id,
        position: { x: 50, z: 50, heading: 0 },
        inventory: starterInventory(content, TEST_CLASS.id, 0),
      },
    });
    sim.step();
    const entity = findPlayerEntity(sim.world, 'char-a') as EntityId;
    return { sim, db, byId, entity };
  }

  it('returns three fresh invariants', () => {
    const { byId } = setup();
    expect(
      ['ledger_matches_inventory', 'loot_committed_once', 'no_stale_claim'].map(byId),
    ).toHaveLength(3);
  });

  it('ledger_matches_inventory catches a sim view that drifted from the DB', () => {
    const { sim, byId, entity } = setup();
    const invariant = byId('ledger_matches_inventory');
    expect(invariant.check(sim, REPORT)).toBeNull();
    const view = sim.world.require(entity, Inventory);
    sim.world.add(entity, Inventory, { ...view, currency: view.currency + 1 });
    expect(invariant.check(sim, REPORT)).toMatch(/char-a: sim r1 .* != DB r1/);
  });

  it('loot_committed_once catches a drop committed twice', () => {
    const { sim, byId } = setup();
    const invariant = byId('loot_committed_once');
    const committed = {
      type: 'inventory.committed' as const,
      payload: {
        mutation: {
          mutationId: 1,
          entity: 1,
          characterId: 'char-a',
          reason: 'loot' as const,
          expectedRevision: 1,
          ops: [],
          loot: { lootId: 77 },
        },
        entity: 1,
        applied: true,
        revision: 2,
        changed: [],
        currency: 0,
      },
    };
    expect(invariant.check(sim, { ...REPORT, events: [committed] })).toBeNull();
    expect(invariant.check(sim, { ...REPORT, events: [committed] })).toMatch(/#77 committed again/);
  });

  it('no_stale_claim catches a claim without a pending mutation and an old claim', () => {
    const { sim, byId } = setup();
    const invariant = byId('no_stale_claim');
    const drop = placeDrop(sim, 5);
    expect(invariant.check(sim, REPORT)).toMatch(/claimed by settled mutation 5/);
    sim.world.add(drop, Loot, { ...sim.world.require(drop, Loot), claimMutationId: null });
    expect(invariant.check(sim, REPORT)).toBeNull();
  });

  it('no_stale_claim catches a pending claim older than MAX_CLAIM_AGE_TICKS', () => {
    const { sim, db, byId, entity } = setup();
    const invariant = byId('no_stale_claim');
    db.setDelayTicks(MAX_CLAIM_AGE_TICKS + 10);
    const drop = placeDrop(sim, null);
    sim.enqueue({ type: LOOT_COMMANDS.pickup, actor: entity, payload: { lootId: drop } });
    const messages: Array<string | null> = [];
    for (let i = 0; i <= MAX_CLAIM_AGE_TICKS + 1; i++) {
      messages.push(invariant.check(sim, sim.step()));
    }
    expect(messages.slice(0, MAX_CLAIM_AGE_TICKS + 1).every((m) => m === null)).toBe(true);
    expect(messages.at(-1)).toMatch(/claimed for 51 ticks/);
  });

  it('a real pickup keeps all three invariants green', () => {
    const { sim, byId, entity } = setup();
    const drop = placeDrop(sim, null, 'item.test_fur');
    sim.enqueue({ type: LOOT_COMMANDS.pickup, actor: entity, payload: { lootId: drop } });
    for (let i = 0; i < 3; i++) {
      const report = sim.step();
      for (const id of ['ledger_matches_inventory', 'loot_committed_once', 'no_stale_claim']) {
        expect(byId(id).check(sim, report)).toBeNull();
      }
    }
    expect(sim.world.exists(drop)).toBe(false);
  });
});

/** A drop next to (50, 50) without an owner; `claim` sets `claimMutationId`. */
function placeDrop(sim: Simulation, claim: number | null, itemId = 'item.test_fur'): EntityId {
  const entity = sim.world.createEntity();
  sim.world.add(entity, Position, { x: 50.5, z: 50, heading: 0 });
  sim.world.add(entity, InZone, { zoneId: OPEN_ZONE.id });
  sim.world.add(entity, Loot, {
    itemId,
    qty: 1,
    ownerCharacterId: null,
    ownerEntity: null,
    protectUntilMs: 0,
    protectionEnded: true,
    despawnAtMs: 1e12,
    mobTemplateId: 'mob.test_wolf',
    claimMutationId: claim,
    droppedTick: sim.clock.tick,
  });
  return entity;
}
