/**
 * One fight of a careful player against one mob at its real place, in the real simulation: used by the gates of the main
 * line (foreman.test.ts) and by the fights on ground that hurts (crater.test.ts, M4.18). Real content and GAME_MODULES; only
 * the other mobs of the place are left out (they are killed or pulled away first).
 */
import type { ContentBundle, Mob as MobTemplate, Zone } from '@ronnage/content-schema';
import {
  burningOn,
  castingOf,
  COMBAT_COMMANDS,
  Dead,
  findPlayerEntity,
  GAME_MODULES,
  hasLineOfSight,
  hazardAt,
  hazardGridFor,
  HazardShelter,
  Health,
  INVENTORY_COMMANDS,
  isMoving,
  isSkillReady,
  Mana,
  Mob,
  MOVEMENT_COMMANDS,
  navGridFor,
  nearestWalkable,
  Position,
  PRESENCE_COMMANDS,
  SKILLS_COMMANDS,
  SPAWN_COMMANDS,
  type Point2,
  type Simulation,
} from '@ronnage/sim';
import { autoCommitInventory, createTestSimulation } from '@ronnage/sim/testing';
import { GEAR_TIERS, tierSet, type GearTier } from './economy';

const DRAUGHT = 'item.grand_healing_draught';
const FIGHT_LIMIT_S = 180;

interface Button {
  skill: string;
  on: 'self' | 'mob';
  /** Pressed only below this share of the own health. */
  below?: number;
}
/** What a careful player presses, most urgent first. */
export const HANDS: Readonly<
  Record<string, { distance: number; drinkBelow: number; buttons: Button[] }>
> = {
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

export interface DuelOptions {
  content: ContentBundle;
  classId: string;
  mob: MobTemplate;
  level: number;
  /** Worn set by name (`GEAR_TIERS`). */
  gear: GearTier['name'];
  seed: number;
  /** Mob area of the fight; default: the first one where the mob is no guest (`spawn.mob`). */
  area?: string;
  /** Grand healing draughts in the bag. */
  draughts?: number;
  /** Another spot of the area and another side of the mob with every seed; default: the middle. */
  anySide?: boolean;
  /**
   * M4.18: how the player treats ground that hurts: steps off this long after the first burn (ms); absent = stands still.
   */
  stepsOffAfterMs?: number;
  /** How many of the mob fight together (default 1). */
  count?: number;
  /** M4.18: the player starts on the nearest ground that hurts, within 6 m of its usual place. */
  onHurtingGround?: boolean;
}

export interface Duel {
  won: boolean;
  seconds: number;
  hpLeft: number;
  drank: boolean;
  /** Burns taken from the ground. */
  burns: number;
}

/** The mob alone at its real place and a clear spot `distance` m from it. */
function arena(options: DuelOptions, distance: number) {
  const { content, mob, area: wanted, anySide, seed, count = 1 } = options;
  const zone = Object.values(content.zones).find((z) =>
    z.spawns.some((s) => s.mob === mob.id || s.rare?.mob === mob.id),
  )!;
  const grid = navGridFor(content, zone.id);
  const map = content.maps[zone.map!]!;
  const names = zone.spawns.flatMap((s) =>
    'area' in s && (wanted === undefined ? s.mob === mob.id : s.area === wanted) ? [s.area] : [],
  );
  for (const name of names) {
    const area = map.areas.find((a) => a.name === name);
    if (!area) continue;
    const [u, v] = anySide ? [((seed * 7) % 10) / 9, ((seed * 3) % 10) / 9] : [0.5, 0.5];
    const at = nearestWalkable(grid, area.x + area.width * u, area.z + area.depth * v, 8);
    for (let i = 0; at && i < 32; i++) {
      const angle = (Math.PI * (i + (anySide ? 5 * seed : 0))) / 16;
      const x = at.x + distance * Math.sin(angle);
      const z = at.z + distance * Math.cos(angle);
      if (!nearestWalkable(grid, x, z, 0) || !hasLineOfSight(grid, at, { x, z })) continue;
      const player = options.onHurtingGround ? hurtingSpot(content, zone.id, { x, z }) : { x, z };
      if (!player) continue;
      const solo: Zone = { ...zone, spawns: [{ mob: mob.id, count, center: at, radius: 0 }] };
      return { zone: solo, player };
    }
  }
  throw new Error(`no place for a duel with ${mob.id}`);
}

/** The nearest spot on ground that hurts (at most 6 m away). */
function hurtingSpot(content: ContentBundle, zoneId: string, from: Point2): Point2 | null {
  const hazards = hazardGridFor(content, zoneId);
  for (let radius = 0; hazards && radius <= 6; radius += 0.25) {
    for (let i = 0; i < 32; i++) {
      const x = from.x + radius * Math.sin((Math.PI * i) / 16);
      const z = from.z + radius * Math.cos((Math.PI * i) / 16);
      if (hazardAt(hazards, x, z) !== null) return { x, z };
    }
  }
  return null;
}

/** The nearest harmless spot around a burning character (at most 6 m away). */
function besideTheGround(content: ContentBundle, zoneId: string, from: Point2): Point2 | null {
  const hazards = hazardGridFor(content, zoneId);
  const grid = navGridFor(content, zoneId);
  for (let radius = 0.75; hazards && radius <= 6; radius += 0.75) {
    for (let i = 0; i < 16; i++) {
      const x = from.x + radius * Math.sin((Math.PI * i) / 8);
      const z = from.z + radius * Math.cos((Math.PI * i) / 8);
      const around = [0, 0.6, -0.6].every(
        (d) => hazardAt(hazards, x + d, z) === null && hazardAt(hazards, x, z + d) === null,
      );
      if (around && nearestWalkable(grid, x, z, 0)) return { x, z };
    }
  }
  return null;
}

export function duel(options: DuelOptions): Duel {
  const { content, classId, mob, level, seed, draughts = 1, stepsOffAfterMs } = options;
  const hand = HANDS[classId]!;
  const { zone, player: at } = arena(options, hand.distance);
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
  const tier = GEAR_TIERS.find(({ name }) => name === options.gear)!;
  const items = [
    ...tierSet(content, tier, classId as 'class.warden').map((item) => ({
      slot: `equip:${item.slot!}`,
      instanceId: `worn-${item.slot!}`,
      itemId: item.id,
      qty: 1,
    })),
    { slot: 'bag:0', instanceId: 'draught', itemId: DRAUGHT, qty: draughts },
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
    if (!result.ok) throw new Error(`${command.type}: ${result.reason}`);
  }
  const player = findPlayerEntity(world, 'hero')!;
  // It walked there: no shelter of an arrival.
  if (options.onHurtingGround) world.remove(player, HazardShelter);
  const mobs = world.query(Mob);
  const standing = () => mobs.filter((mob) => world.exists(mob) && !world.has(mob, Dead));
  let target = mobs[0]!;
  const startMs = sim.clock.nowMs;
  let left = draughts;
  let drinkAgainMs = 0;
  let swinging = false;
  let burns = 0;
  let burntAtMs = Number.POSITIVE_INFINITY;
  sim.bus.on('hazards.burned', () => {
    burns += 1;
    burntAtMs = Math.min(burntAtMs, sim.clock.nowMs);
  });
  while (sim.clock.nowMs - startMs < FIGHT_LIMIT_S * 1000) {
    const { hp, maxHp } = world.require(player, Health);
    if (left > 0 && sim.clock.nowMs >= drinkAgainMs && hp / maxHp < hand.drinkBelow) {
      left -= 1;
      drinkAgainMs = sim.clock.nowMs + 1000 * content.balance.inventory.use_cooldown_s + 200;
      const payload = { instanceId: 'draught' };
      sim.enqueue({ type: INVENTORY_COMMANDS.use, actor: player, payload });
    }
    const { nowMs } = sim.clock;
    if (stepsOffAfterMs !== undefined && nowMs - burntAtMs >= stepsOffAfterMs) {
      burntAtMs = Number.POSITIVE_INFINITY;
      const spot =
        burningOn(world, player) === null
          ? null
          : besideTheGround(content, zone.id, world.require(player, Position));
      if (spot) {
        sim.enqueue({
          type: MOVEMENT_COMMANDS.moveTo,
          actor: player,
          payload: { ...spot, seq: 1 },
        });
        // The walk ends the auto-attack; it goes on when the character stands again.
        swinging = false;
        sim.step();
        continue;
      }
    }
    if (stepsOffAfterMs !== undefined && !swinging && isMoving(world, player)) {
      sim.step();
      continue;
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
    const [next] = standing();
    const over = next === undefined;
    if (next !== undefined && next !== target) {
      target = next;
      swinging = false;
    }
    if (over || world.has(player, Dead)) {
      const own = world.require(player, Health);
      return {
        won: over && !world.has(player, Dead),
        seconds: (sim.clock.nowMs - startMs) / 1000,
        hpLeft: own.hp / own.maxHp,
        drank: left < draughts,
        burns,
      };
    }
  }
  return { won: false, seconds: FIGHT_LIMIT_S, hpLeft: 0, drank: left < draughts, burns };
}
