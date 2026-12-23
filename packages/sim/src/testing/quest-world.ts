/**
 * M6.1 scenario fixture of the `quests` tests (docs/milestones/M6.1.md §6): the trade world of M6 with
 * the quests of `quest-fixture.ts`, both people within reach of (51, 51) and a passive crowd of mobs with
 * a drop table. Internal to the sim package's tests; never the real game content.
 */
import type { ContentBundle, Quest } from '@ronnage/content-schema';
import type { InventorySnapshot } from '@ronnage/shared';
import type { CommandResult, EntityId } from '../core';
import { NPC_COMMANDS } from '../modules/npc';
import { QUESTS_COMMANDS, type QuestRestorePayload } from '../modules/quests';
import { Position } from '../modules/spatial';
import { applyDamage } from '../modules/vitals';
import { contextOf, WORLD_TEST_ZONE_ID } from './index';
import { TEST_KEEPER_ID, TEST_TRADER_ID } from './npc-fixture';
import { withTestQuests } from './quest-fixture';
import { TRADE_MOB, tradeWorld, type TradeWorld, type TradeWorldOptions } from './trade-fixture';

/** Between both people. */
export const QUEST_START = { x: 51, z: 51 };
export const QUEST_MOBS_AT = { x: 60, z: 60 };
/** The contract day of the fixture. */
export const QUEST_DAY = '2026-12-23';

export interface QuestWorldOptions extends Omit<TradeWorldOptions, 'quests' | 'tweak'> {
  /** Quests besides those of the fixture. */
  extra?: Quest[];
  change?: (content: ContentBundle) => ContentBundle;
  /** False = no `quests.day_changed` yet. */
  day?: string | false;
}

export interface QuestWorld extends TradeWorld {
  /** Spawns a character and opens its log (`rows` = what the room read from the DB). */
  join(
    characterId: string,
    options?: {
      at?: { x: number; z: number };
      level?: number;
      inventory?: InventorySnapshot;
      rows?: Partial<Omit<QuestRestorePayload, 'entity'>>;
    },
  ): EntityId;
  restore(entity: EntityId, rows?: Partial<Omit<QuestRestorePayload, 'entity'>>): CommandResult;
  talk(entity: EntityId, npcId: string): CommandResult;
  accept(entity: EntityId, questId: string, npcId?: string): CommandResult;
  turnIn(entity: EntityId, questId: string, npcId?: string, choice?: string): CommandResult;
  place(entity: EntityId, at: { x: number; z: number }): void;
  /** Kills the next living mob with the last blow of `entity`. */
  kill(entity: EntityId, others?: { entity: EntityId; damage: number }[]): EntityId;
}

export function questWorld(options: QuestWorldOptions = {}): QuestWorld {
  const { extra = [], change, day = QUEST_DAY, ...trade } = options;
  const world = tradeWorld({
    trader: { x: 50, z: 50 },
    keeper: { x: 52, z: 50 },
    mobAt: QUEST_MOBS_AT,
    ...trade,
    quests: true,
    tweak: (base) => {
      const content = withTestQuests(base, WORLD_TEST_ZONE_ID, {
        mob: TRADE_MOB.id,
      });
      const zone = content.zones[WORLD_TEST_ZONE_ID]!;
      const quests = content.quests!;
      const full: ContentBundle = {
        ...content,
        quests: { ...quests, quests: [...quests.quests, ...extra] },
        zones: {
          ...content.zones,
          [zone.id]: { ...zone, spawns: zone.spawns.map((spawn) => ({ ...spawn, count: 12 })) },
        },
      };
      return change?.(full) ?? full;
    },
  });
  const { sim } = world;
  const run: QuestWorld['run'] = (type, actor, payload) => world.run(type, actor, payload);
  if (day !== false) run(QUESTS_COMMANDS.dayChanged, null, { day });
  const mobs = sim.world.query(Position).filter((entity) => {
    const { x, z } = sim.world.require(entity, Position);
    return x === QUEST_MOBS_AT.x && z === QUEST_MOBS_AT.z;
  });
  const restore: QuestWorld['restore'] = (entity, rows = {}) =>
    run(QUESTS_COMMANDS.restore, null, {
      entity,
      active: [],
      done: [],
      doneToday: [],
      unpaid: [],
      ...rows,
    });
  return {
    ...world,
    restore,
    join(characterId, { at = QUEST_START, rows, ...spawn } = {}) {
      const entity = world.spawn(characterId, at, spawn);
      if (!restore(entity, rows).ok) throw new Error('restore failed');
      return entity;
    },
    talk: (entity, npcId) => run(NPC_COMMANDS.interact, entity, { npcId }),
    accept(entity, questId, npcId = TEST_KEEPER_ID) {
      run(NPC_COMMANDS.interact, entity, { npcId });
      return run(QUESTS_COMMANDS.accept, entity, { npcId, questId });
    },
    turnIn(entity, questId, npcId = TEST_KEEPER_ID, choice) {
      run(NPC_COMMANDS.interact, entity, { npcId });
      return run(QUESTS_COMMANDS.turnIn, entity, { npcId, questId, ...(choice ? { choice } : {}) });
    },
    place(entity, at) {
      sim.world.add(entity, Position, { ...at, heading: 0 });
    },
    kill(entity, others = []) {
      const mob = mobs.shift();
      if (mob === undefined) throw new Error('no mob left');
      const ctx = contextOf(sim);
      for (const other of others) applyDamage(ctx, mob, other.damage, other.entity);
      applyDamage(ctx, mob, 100_000, entity);
      return mob;
    },
  };
}

export { TEST_KEEPER_ID, TEST_TRADER_ID };
