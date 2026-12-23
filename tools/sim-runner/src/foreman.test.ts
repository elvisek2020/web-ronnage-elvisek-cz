/**
 * The gate at level 18 (docs/milestones/M6.1.md §12.4, rule 10 of §3): `quest.black_watch` asks for one
 * ash foreman, an elite of level 19 that heals beyond his leash. The main line never needs a second
 * player, so both classes must beat him alone at the level of the quest, in the gear a shop sells there
 * (`highland`), with their own skills and ONE grand healing draught, in at least 80 % of 50 seeds.
 * Real content, real GAME_MODULES, real place; only the other mobs of the place are left out (they are
 * killed or pulled away first). The player stands still and presses what a careful person presses.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle, Mob as MobTemplate, Zone } from '@ronnage/content-schema';
import {
  castingOf,
  COMBAT_COMMANDS,
  Dead,
  findPlayerEntity,
  GAME_MODULES,
  hasLineOfSight,
  Health,
  INVENTORY_COMMANDS,
  isSkillReady,
  Mana,
  Mob,
  navGridFor,
  nearestWalkable,
  PRESENCE_COMMANDS,
  SKILLS_COMMANDS,
  SPAWN_COMMANDS,
  type Point2,
  type Simulation,
} from '@ronnage/sim';
import { autoCommitInventory, createTestSimulation } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { GEAR_TIERS, tierSet } from './economy';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');
const FOREMAN = 'mob.ash_foreman';
const GATE = 'quest.black_watch';
const DRAUGHT = 'item.grand_healing_draught';
const SEEDS = Array.from({ length: 50 }, (_, i) => i + 1);
const MIN_WINS = 0.8;
const FIGHT_LIMIT_S = 180;

interface Button {
  skill: string;
  on: 'self' | 'mob';
  /** Pressed only below this share of the own health. */
  below?: number;
}
/** What a careful player presses, most urgent first. */
const HANDS: Readonly<Record<string, { distance: number; drinkBelow: number; buttons: Button[] }>> =
  {
    'class.warden': {
      distance: 1.6,
      drinkBelow: 0.45,
      buttons: [
        { skill: 'skill.second_wind', on: 'self', below: 0.8 },
        { skill: 'skill.iron_skin', on: 'self' },
        { skill: 'skill.hamstring', on: 'mob' },
        { skill: 'skill.battle_cry', on: 'self' },
        { skill: 'skill.heavy_blow', on: 'mob' },
      ],
    },
    'class.rune_mage': {
      distance: 17,
      drinkBelow: 0.45,
      buttons: [
        { skill: 'skill.mending_rune', on: 'self', below: 0.8 },
        { skill: 'skill.ward_rune', on: 'self' },
        { skill: 'skill.frost_rune', on: 'mob' },
        { skill: 'skill.rune_burst', on: 'mob' },
        { skill: 'skill.spark_rune', on: 'mob' },
      ],
    },
  };

let content: ContentBundle;
let level: number;

beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
  const gate = content.quests?.quests.find((quest) => quest.id === GATE);
  if (!gate) throw new Error(`no ${GATE}`);
  level = gate.min_level;
}, 120_000);

/** The foreman alone at his real place and a clear spot `distance` m from him. */
function arena(mob: MobTemplate, distance: number) {
  const zone = Object.values(content.zones).find((z) => z.spawns.some((s) => s.mob === mob.id))!;
  const grid = navGridFor(content, zone.id);
  const map = content.maps[zone.map!]!;
  for (const spawn of zone.spawns.filter((s) => s.mob === mob.id)) {
    const area = 'area' in spawn ? map.areas.find((a) => a.name === spawn.area) : undefined;
    if (!area) continue;
    const at = nearestWalkable(grid, area.x + area.width / 2, area.z + area.depth / 2, 8);
    for (let i = 0; at && i < 32; i++) {
      const angle = (Math.PI * i) / 16;
      const x = at.x + distance * Math.sin(angle);
      const z = at.z + distance * Math.cos(angle);
      if (!nearestWalkable(grid, x, z, 0) || !hasLineOfSight(grid, at, { x, z })) continue;
      const solo: Zone = { ...zone, spawns: [{ mob: mob.id, count: 1, center: at, radius: 0 }] };
      const player: Point2 = { x, z };
      return { zone: solo, player };
    }
  }
  throw new Error(`no place for a duel with ${mob.id}`);
}

interface Duel {
  won: boolean;
  seconds: number;
  hpLeft: number;
  drank: boolean;
}

function duel(classId: string, mob: MobTemplate, seed: number): Duel {
  const hand = HANDS[classId]!;
  const { zone, player: at } = arena(mob, hand.distance);
  const sim: Simulation = createTestSimulation({
    modules: GAME_MODULES,
    seed,
    content: {
      ...content,
      mobs: { ...content.mobs, [mob.id]: mob },
      zones: { ...content.zones, [zone.id]: zone },
    },
  });
  autoCommitInventory(sim);
  const { world } = sim;
  const tier = GEAR_TIERS.filter((t) => t.crafted && t.level <= level).at(-2)!;
  expect(tier.name).toBe('highland');
  const items = [
    ...tierSet(content, tier, classId as 'class.warden').map((item) => ({
      slot: `equip:${item.slot!}`,
      instanceId: `worn-${item.slot!}`,
      itemId: item.id,
      qty: 1,
    })),
    { slot: 'bag:0', instanceId: 'draught', itemId: DRAUGHT, qty: 1 },
  ];
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: zone.id } });
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId: 'hero',
      name: 'Zkouška',
      classId,
      zoneId: zone.id,
      position: { ...at, heading: 0 },
      progress: { level, xp: 0, sp: 0 },
      inventory: { revision: 1, currency: 0, items },
    },
  });
  for (const { command, result } of sim.step().commands) {
    expect(result, command.type).toEqual({ ok: true });
  }
  const player = findPlayerEntity(world, 'hero')!;
  const target = world.query(Mob)[0]!;
  const startMs = sim.clock.nowMs;
  let drank = false;
  let swinging = false;
  while (sim.clock.nowMs - startMs < FIGHT_LIMIT_S * 1000) {
    const { hp, maxHp } = world.require(player, Health);
    if (!drank && hp / maxHp < hand.drinkBelow) {
      drank = true;
      const payload = { instanceId: 'draught' };
      sim.enqueue({ type: INVENTORY_COMMANDS.use, actor: player, payload });
    }
    const mp = world.require(player, Mana).mp;
    const button = castingOf(world, player)
      ? undefined
      : hand.buttons.find(
          ({ skill, below = 2 }) =>
            hp / maxHp < below &&
            mp >= content.skills[skill]!.mp_cost &&
            isSkillReady(world, player, skill, sim.clock.nowMs),
        );
    if (button) {
      const targetId = button.on === 'self' ? player : target;
      const payload = { skillId: button.skill, targetId };
      sim.enqueue({ type: SKILLS_COMMANDS.use, actor: player, payload });
    } else if (!swinging && classId === 'class.warden') {
      swinging = true;
      sim.enqueue({ type: COMBAT_COMMANDS.attack, actor: player, payload: { entityId: target } });
    }
    sim.step();
    const over = !world.exists(target) || world.has(target, Dead);
    if (over || world.has(player, Dead)) {
      const own = world.require(player, Health);
      return {
        won: over && !world.has(player, Dead),
        seconds: (sim.clock.nowMs - startMs) / 1000,
        hpLeft: own.hp / own.maxHp,
        drank,
      };
    }
  }
  return { won: false, seconds: FIGHT_LIMIT_S, hpLeft: 0, drank };
}

describe('the ash foreman of quest.black_watch (M6.1.md §12.4)', () => {
  it.each(Object.keys(HANDS))('%s beats him alone in at least four of five fights', (classId) => {
    const mob = content.mobs[FOREMAN]!;
    const duels = SEEDS.map((seed) => duel(classId, mob, seed));
    const won = duels.filter((d) => d.won);
    const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
    const summary =
      `${classId} level ${level}: ${won.length}/${duels.length} won, ` +
      `${mean(duels.map((d) => d.seconds)).toFixed(0)} s, ` +
      `${(100 * mean(won.map((d) => d.hpLeft))).toFixed(0)} % HP left, ` +
      `draught in ${duels.filter((d) => d.drank).length}`;
    expect(won.length / duels.length, summary).toBeGreaterThanOrEqual(MIN_WINS);
  });
});
