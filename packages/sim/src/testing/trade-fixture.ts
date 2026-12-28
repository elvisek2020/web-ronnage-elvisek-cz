/**
 * M6 scenario fixture of the `npc` and `shop` tests (docs/milestones/M6.md §9): the open world test
 * zone with the two people of `npc-fixture.ts`, every module a conversation or trade touches, the
 * fake InventoryService and a character placed next to the trader. Internal to the sim package's
 * tests; never the real game content.
 */
import type {
  Balance,
  BuckleRules,
  ChestRules,
  ContentBundle,
  ZoneMap,
} from '@ronnage/content-schema';
import type { InventorySnapshot } from '@ronnage/shared';
import type { Command, CommandResult, EmittedEvent, EntityId, Simulation } from '../core';
import { bucklesModule } from '../modules/buckles';
import { chestModule } from '../modules/chest';
import { companionsModule } from '../modules/companions';
import { inventoryModule } from '../modules/inventory';
import { Loot, lootModule } from '../modules/loot';
import { NPC_COMMANDS, npcModule } from '../modules/npc';
import { findPlayerEntity, PRESENCE_COMMANDS, type SpawnPayload } from '../modules/presence';
import { encountersModule } from '../modules/encounters';
import { eventsModule } from '../modules/events';
import { answersModule } from '../modules/answers';
import { questsModule } from '../modules/quests';
import { shopModule } from '../modules/shop';
import { InZone, Position } from '../modules/spatial';
import { Mob, SPAWN_COMMANDS } from '../modules/spawn';
import {
  createTestSimulation,
  createTestSkill,
  createWorldTestContent,
  testEffect,
  TEST_TRADER_ID,
  withTestBuckles,
  withTestChests,
  withTestPeople,
  WORLD_TEST_CLASS_ID,
  WORLD_TEST_MODULES,
  WORLD_TEST_ZONE_ID,
  type TestPeopleOptions,
} from './index';
import { autoCommitInventory, type AutoCommitInventory } from './inventory';
import { m5Mob, RICH_TABLE, COIN_TABLE, M5_ITEMS } from './inventory-fixture';

/** Skills of the test class: a cast and an instant one on an enemy, a cast on itself, a root. */
export const TRADE_SKILLS = {
  bolt: createTestSkill({
    id: 'skill.test_bolt',
    castTimeS: 1,
    rangeM: 20,
    effects: [testEffect.damage(1)],
  }),
  jab: createTestSkill({ id: 'skill.test_jab', rangeM: 20, effects: [testEffect.damage(1)] }),
  mend: createTestSkill({
    id: 'skill.test_mend',
    target: 'self',
    castTimeS: 1,
    effects: [testEffect.heal(5)],
  }),
} as const;

/** A passive mob with a coin drop table; it never fights back. */
export const TRADE_MOB = m5Mob('mob.test_far', COIN_TABLE.id, { hp: 1000 });

export interface TradeWorldOptions extends TestPeopleOptions {
  map?: ZoneMap;
  /** A passive mob with a coin drop table stands here. */
  mobAt?: { x: number; z: number };
  movement?: Partial<Balance['movement']>;
  shop?: Partial<Balance['shop']>;
  bagSlots?: number;
  /** Duration of the fake DB commit. */
  delayTicks?: number;
  seed?: number;
  /** M6.5: `withTestChests` on the content and the module `chest`; overrides of `balance.chest`. */
  chests?: Partial<ChestRules>;
  /** V3: `withTestBuckles` on the content and the module `buckles`; overrides of `balance.buckles`. */
  buckles?: Partial<BuckleRules>;
  /** M6.5: the account of a character (its shared chest). */
  accountOf?: (characterId: string) => string;
  /** M6.1: adds the module `quests`. */
  quests?: true;
  /** D2: adds the module `companions` (with `quests`). */
  companions?: true;
  /** Last change of the content (M6.1: `withTestQuests`). */
  tweak?: (content: ContentBundle) => ContentBundle;
}

export interface TradeWorld {
  sim: Simulation;
  db: AutoCommitInventory;
  log: EmittedEvent[];
  /** Dispatches a command in the next step and returns its result. */
  run(type: string, actor: EntityId | null, payload: unknown): CommandResult;
  /** Spawns a character (one step). */
  spawn(
    characterId: string,
    at: { x: number; z: number },
    options?: { inventory?: InventorySnapshot; level?: number },
  ): EntityId;
  /** `presence.despawn` (one step). */
  leave(characterId: string): void;
  /** The first mob of the zone. */
  mob(): EntityId;
}

/** Deep copy of plain content. */
const copyOf = <T>(data: T): T => JSON.parse(JSON.stringify(data)) as T;

export function tradeContent(options: TradeWorldOptions = {}): ContentBundle {
  const base = createWorldTestContent({
    ...(options.map ? { map: options.map } : {}),
    ...(options.mobAt ? { mobAt: options.mobAt } : {}),
  });
  const zone = base.zones[WORLD_TEST_ZONE_ID];
  const cls = base.classes[WORLD_TEST_CLASS_ID];
  if (!zone || !cls) throw new Error('trade fixture: no zone or class');
  const skills = Object.values(TRADE_SKILLS);
  const content = withTestPeople(
    {
      ...base,
      items: M5_ITEMS,
      mobs: { [TRADE_MOB.id]: TRADE_MOB },
      drop_tables: { [COIN_TABLE.id]: COIN_TABLE, [RICH_TABLE.id]: RICH_TABLE },
      skills: Object.fromEntries(skills.map((skill) => [skill.id, skill])),
      classes: { [cls.id]: { ...cls, skills: skills.map((skill) => skill.id) } },
      zones: {
        [zone.id]: {
          ...zone,
          spawns: options.mobAt
            ? [{ mob: TRADE_MOB.id, count: 1, center: options.mobAt, radius: 0 }]
            : [],
        },
      },
      balance: {
        ...base.balance,
        movement: { ...base.balance.movement, ...options.movement },
        shop: { ...base.balance.shop, ...options.shop },
        inventory: {
          ...base.balance.inventory,
          slots: options.bagSlots ?? base.balance.inventory.slots,
        },
      },
    },
    WORLD_TEST_ZONE_ID,
    options,
  );
  // Own copies, so a scenario may change them.
  const own = {
    ...content,
    dialogues: copyOf(content.dialogues),
    shops: copyOf(content.shops),
  };
  const chests = options.chests ? withTestChests(own, options.chests) : own;
  const kept = options.buckles ? withTestBuckles(chests, options.buckles) : chests;
  return options.tweak?.(kept) ?? kept;
}

export function tradeWorld(options: TradeWorldOptions = {}): TradeWorld {
  const sim = createTestSimulation({
    modules: [
      ...WORLD_TEST_MODULES,
      inventoryModule,
      lootModule,
      npcModule,
      shopModule,
      ...(options.chests ? [chestModule] : []),
      ...(options.buckles ? [bucklesModule] : []),
      // R2.3: `quests` stands on `events`.
      ...(options.quests ? [encountersModule, eventsModule, questsModule, answersModule] : []),
      ...(options.companions ? [companionsModule] : []),
    ],
    seed: options.seed ?? 42,
    content: tradeContent(options),
  });
  const db = autoCommitInventory(sim, {
    delayTicks: options.delayTicks ?? 0,
    ...(options.accountOf && { accountOf: options.accountOf }),
  });
  const log: EmittedEvent[] = [];
  sim.bus.onAny((event) => log.push(event));
  if (options.mobAt) {
    sim.enqueue({
      type: SPAWN_COMMANDS.populate,
      actor: null,
      payload: { zoneId: WORLD_TEST_ZONE_ID },
    });
    sim.step();
  }
  const run = (type: string, actor: EntityId | null, payload: unknown): CommandResult => {
    const command: Command = { type, actor, payload };
    sim.enqueue(command);
    const outcome = sim.step().commands.find((candidate) => candidate.command === command);
    if (!outcome) throw new Error(`${type} was not dispatched`);
    return outcome.result;
  };
  return {
    sim,
    db,
    log,
    run,
    spawn(characterId, at, spawnOptions = {}) {
      const payload: SpawnPayload = {
        characterId,
        name: characterId,
        classId: WORLD_TEST_CLASS_ID,
        zoneId: WORLD_TEST_ZONE_ID,
        position: { x: at.x, z: at.z, heading: 0 },
        ...(spawnOptions.inventory ? { inventory: spawnOptions.inventory } : {}),
        ...(spawnOptions.level ? { progress: { level: spawnOptions.level, xp: 0, sp: 0 } } : {}),
      };
      if (!run(PRESENCE_COMMANDS.spawn, null, payload).ok) throw new Error('spawn failed');
      const entity = findPlayerEntity(sim.world, characterId);
      if (entity === undefined) throw new Error(`${characterId} did not spawn`);
      return entity;
    },
    leave(characterId) {
      if (!run(PRESENCE_COMMANDS.despawn, null, { characterId, reason: 'leave' }).ok) {
        throw new Error('despawn failed');
      }
    },
    mob() {
      const mob = sim.world.query(Mob)[0];
      if (mob === undefined) throw new Error('no mob');
      return mob;
    },
  };
}

/** Talks to an NPC in range and opens its shop (three steps). */
export function openTrade(world: TradeWorld, entity: EntityId, npcId = TEST_TRADER_ID): void {
  const talk = world.run(NPC_COMMANDS.interact, entity, { npcId });
  const dialogue = world.log.findLast((event) => event.type === 'npc.dialogue');
  const node = dialogue?.type === 'npc.dialogue' ? dialogue.payload.node : '';
  const chosen = world.run(NPC_COMMANDS.choose, entity, { npcId, node, option: 'shop' });
  if (!talk.ok || !chosen.ok) throw new Error('the shop did not open');
}

/** A free drop on the ground (nobody's, for a minute). */
export function placeDrop(
  world: TradeWorld,
  at: { x: number; z: number },
  itemId = 'item.trade_pelt',
  qty = 1,
): EntityId {
  const { world: ecs, clock } = world.sim;
  const drop = ecs.createEntity();
  ecs.add(drop, Position, { ...at, heading: 0 });
  ecs.add(drop, InZone, { zoneId: WORLD_TEST_ZONE_ID });
  ecs.add(drop, Loot, {
    itemId,
    qty,
    ownerCharacterId: null,
    ownerEntity: null,
    protectUntilMs: 0,
    protectionEnded: true,
    despawnAtMs: clock.nowMs + 60_000,
    mobTemplateId: TRADE_MOB.id,
    claimMutationId: null,
    claimAuto: false,
    expiryWarned: false,
    droppedTick: clock.tick,
  });
  return drop;
}
