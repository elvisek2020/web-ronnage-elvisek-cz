/**
 * D1 scenario fixture (docs/milestones/D1.md): an open meadow of 200 × 200 m with three stones, every module, the numbers of `balance.party` awake, two classes with a healing
 * and a taunting skill, and creatures that stand still. Never the real game content.
 */
import type { ContentBundle, DropTable, PartyRules } from '@ronnage/content-schema';
import type { InventorySnapshot } from '@ronnage/shared';
import type { CommandResult, EmittedEvent, EntityId, SimContext, Simulation } from '../core';
import { letGoOf } from '../modules/ai';
import { DISCOVERY_COMMANDS } from '../modules/discovery';
import { PARTY_COMMANDS, partyInviteOf, partyOf } from '../modules/party';
import { findPlayerEntity, Player, PRESENCE_COMMANDS } from '../modules/presence';
import { PROGRESSION_COMMANDS } from '../modules/progression';
import { GAME_MODULES } from '../modules/registry';
import { Position } from '../modules/spatial';
import { spawnMobAt } from '../modules/spawn';
import { applyDamage } from '../modules/vitals';
import {
  contextOf,
  createTestClass,
  createTestMob,
  createTestSimulation,
  createTestSkill,
  createWorldTestContent,
  testEffect,
  WORLD_TEST_ZONE_ID,
} from './index';
import { FIGHTER, M5_ITEMS, MAGE, RICH_TABLE } from './inventory-fixture';
import { autoCommitInventory } from './inventory';

/** As content/balance.yaml. */
export const TEST_PARTY_RULES: PartyRules = {
  enabled: true,
  max: 3,
  invite: {
    ...{ answer_s: 60, per_window: 5, guest_per_window: 3, window_s: 600 },
    ...{ refusals: 2, unanswered: 2, silence_s: 600 },
  },
  away_s: 600,
  again_s: 600,
  remember_s: 1800,
  hand: { radius_m: 60, within_s: 20 },
  reward: {
    ...{ ordinary_xp: 18, ordinary_exponent: 1.45, above_own_level: 2, by_hands: [1, 0.8, 0.7] },
    ...{
      carried: { above: 1, times: 1.34, least: 0.4 },
      in_step_share: 0.25,
      in_step_worth_max: 3,
    },
  },
  loot: { wear_above_level: 2 },
  step: { range_m: 120, gone_s: 60 },
  meet: { channel_s: 8, cooldown_s: 600, near_m: 60 },
  calls: { every_s: 2, burst: 3, mark_s: 60 },
};

export const PARTY_AT = { x: 50, z: 50 };
const MAX_LEVEL = 20;
export const MEND = createTestSkill({
  ...{ id: 'skill.test_mend', target: 'ally', rangeM: 20 },
  effects: [testEffect.heal(20)],
});
export const JEER = createTestSkill({
  ...{ id: 'skill.test_jeer', target: 'self' },
  effects: [testEffect.taunt(10, 9)],
});
/** A thing, a purse and a coat only a fighter of level 3 wears. */
export const PARTY_TABLE: DropTable = {
  ...{ id: 'drop.test_party', currency: { min: 5, max: 5, chance: 1 } },
  groups: [
    { chance: 1, items: [{ item: 'item.test_fur', min: 1, max: 1, weight: 1 }] },
    { chance: 1, items: [{ item: 'item.test_blade', min: 1, max: 1, weight: 1 }] },
  ],
};

export function partyContent(rules: PartyRules | null = TEST_PARTY_RULES): ContentBundle {
  const base = createWorldTestContent();
  const cls = (id: `class.${string}`, baseHp: number) =>
    createTestClass({
      ...{ id, zoneId: WORLD_TEST_ZONE_ID, baseHp, baseMp: 60, growth: { patk: 2, pdef: 1 } },
      skills: [MEND.id, JEER.id],
    });
  const mobs = [1, 4, 6, 14, 18].map((level) =>
    createTestMob({
      ...{ id: `mob.test_l${level}` as const, level, dropTable: 'drop.test_party' as const },
      ...{ xp: Math.round(18 * level ** 1.45), sp: Math.round(1.5 * level ** 1.45) },
      ...{ ai: { type: 'passive', aggro_range: 0 }, stats: { hp: 1000, patk: 1 } },
    }),
  );
  const { party: _none, ...balance } = base.balance;
  return {
    ...base,
    classes: { [FIGHTER]: cls(FIGHTER, 137), [MAGE]: cls(MAGE, 91) },
    items: M5_ITEMS,
    skills: { [MEND.id]: MEND, [JEER.id]: JEER },
    drop_tables: { [PARTY_TABLE.id]: PARTY_TABLE, [RICH_TABLE.id]: RICH_TABLE },
    mobs: Object.fromEntries(mobs.map((mob) => [mob.id, mob])),
    shops: {
      'shop.test_smith': {
        ...{ id: 'shop.test_smith', name_key: 'shop.test_smith.name', price_factor: 1 },
        stock: [{ item: 'item.test_sword' }, { item: 'item.test_shield' }],
      },
    },
    balance: {
      ...balance,
      xp_curve: { ...balance.xp_curve, max_level: MAX_LEVEL },
      progression: {
        ...balance.progression,
        xp_to_next: Array.from({ length: MAX_LEVEL - 1 }, (_, i) => 100 * (i + 1) ** 2),
      },
      ...(rules ? { party: rules } : {}),
    },
  };
}

export interface PartyWorld {
  sim: Simulation;
  ctx: SimContext;
  log: EmittedEvent[];
  /** Dispatches a command in the next step. */
  run(type: string, actor: EntityId | null, payload: unknown): CommandResult;
  /** A character `dx` metres from the meeting point. */
  enter(
    id: string,
    level?: number,
    options?: { cls?: string; dx?: number; bot?: true; inventory?: InventorySnapshot },
  ): EntityId;
  leave(id: string): void;
  /** One asks, the other says yes. */
  bind(from: EntityId, to: EntityId): void;
  /** `progression.step` beside this one. */
  step(entity: EntityId, friend: EntityId | null): CommandResult;
  /** A creature without a brain: it strikes only by `strike`. */
  mob(level: number, at?: { x: number; z: number }): EntityId;
  /** A swing as `combat` reports and applies it; `miss` = nothing taken. */
  strike(src: EntityId, dst: EntityId, amount?: number): void;
  place(entity: EntityId, x: number, z?: number): void;
  seconds(s: number): void;
  idOf(entity: EntityId): string;
}

export function partyWorld(content: ContentBundle = partyContent(), seed = 42): PartyWorld {
  const sim = createTestSimulation({ modules: GAME_MODULES, content, seed });
  autoCommitInventory(sim);
  const { world, bus } = sim;
  const ctx = contextOf(sim);
  const log: EmittedEvent[] = [];
  bus.onAny((event) => log.push(event));
  const run: PartyWorld['run'] = (type, actor, payload) => {
    sim.enqueue({ type, actor, payload });
    return sim.step().commands[0]!.result;
  };
  const idOf = (entity: EntityId) => world.require(entity, Player).characterId;
  const must = (result: CommandResult) => {
    if (!result.ok) throw new Error(`refused: ${result.reason}`);
  };
  return {
    ...{ sim, ctx, log, run, idOf },
    enter(id, level = 1, { cls = FIGHTER, dx = 0, bot, inventory } = {}) {
      const payload = {
        ...{ characterId: id, name: id, classId: cls, zoneId: WORLD_TEST_ZONE_ID },
        position: { x: PARTY_AT.x + dx, z: PARTY_AT.z, heading: 0 },
        progress: { level, xp: 0, sp: 0 },
        ...(inventory ? { inventory } : {}),
        ...(bot ? { bot } : {}),
      };
      must(run(PRESENCE_COMMANDS.spawn, null, payload));
      const entity = findPlayerEntity(world, id)!;
      must(run(DISCOVERY_COMMANDS.restore, null, { entity, waystones: [], landmarks: [] }));
      return entity;
    },
    leave: (id) => must(run(PRESENCE_COMMANDS.despawn, null, { characterId: id, reason: 'leave' })),
    bind(from, to) {
      must(run(PARTY_COMMANDS.invite, from, { characterId: idOf(to) }));
      const { id } = partyInviteOf(world, idOf(to))!;
      must(run(PARTY_COMMANDS.answer, to, { id, yes: true }));
    },
    step(entity, friend) {
      const member =
        friend === null
          ? null
          : partyOf(world, idOf(entity)).find((one) => one.entity === friend)!.member;
      return run(PROGRESSION_COMMANDS.step, entity, { member });
    },
    mob(level, at = { x: PARTY_AT.x, z: PARTY_AT.z + 1 }) {
      const templateId = `mob.test_l${level}`;
      const entity = spawnMobAt(ctx, { templateId, zoneId: WORLD_TEST_ZONE_ID, ...at });
      if (entity === null) throw new Error('no ground for the creature');
      letGoOf(world, entity);
      return entity;
    },
    strike(src, dst, amount = 0) {
      const blow = { src, dst, dmg: amount, crit: false, miss: amount === 0, killed: false };
      bus.emit('combat.attack_resolved', blow);
      if (amount > 0) applyDamage(ctx, dst, amount, src);
    },
    place(entity, x, z = PARTY_AT.z) {
      world.add(entity, Position, { x, z, heading: 0 });
    },
    seconds(s) {
      for (let i = 0; i < s * 10; i++) sim.step();
    },
  };
}
