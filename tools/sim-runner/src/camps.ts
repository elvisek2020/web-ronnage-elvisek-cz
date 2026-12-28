/**
 * R2.2 (docs/milestones/R2.md §14.2): one careful player against one pair of a camp of the Popeláři, in the real simulation at the
 * real place, with everybody of all three camps at home (what they call and what they see decides the fight as much as their blows);
 * the other creatures of the zone are left out. He comes from outside, begins with the weaker one of the pair, leaves four marks
 * of five and breaks what can be broken. Fights: camps.test.ts. P2 (docs/milestones/T2.md §8): the same for the pairs of the Bdělí on
 * Dlouhá kosa, named by their band: vigil.test.ts.
 */
import type { ClassId, ContentBundle, Zone } from '@ronnage/content-schema';
import type { AnswerNow } from '@ronnage/shared';
import {
  autoAttackTargetOf,
  BRANCHES_COMMANDS,
  type BranchLendPayload,
  COMBAT_COMMANDS,
  Dead,
  findPlayerEntity,
  GAME_MODULES,
  hasLineOfSight,
  HazardShelter,
  Health,
  INVENTORY_COMMANDS,
  Mob,
  navGridFor,
  nearestWalkable,
  Position,
  PRESENCE_COMMANDS,
  SKILLS_COMMANDS,
  SPAWN_COMMANDS,
  type EntityId,
  type Point2,
  type Simulation,
} from '@ronnage/sim';
import { autoCommitInventory, createTestSimulation } from '@ronnage/sim/testing';
import { holdsMark } from './answers-hands';
import { Dodger } from './dodge';
import { buttonsOf, HANDS, nextButton, pressedOf } from './duel';
import { GEAR_TIERS, tierSet, type GearTier } from './economy';

export const ASH_BAND = 'ash_people';
export const VIGIL_BAND = 'vigil';
const ZONE_ID = 'zone.greenhollow';
const DRAUGHT = 'item.grand_healing_draught';
const FIGHT_LIMIT_S = 180;
/** Where he stops to look before he begins: out of sight of all of them (m from the middle of the pair). */
const LOOK_M = 17;
/** Directions he may come from: the way out of the camp, and this much to both sides of it (radians). */
const SPREAD = Math.PI / 4;

export interface Pair {
  at: Point2;
  mobs: [string, string];
  /** Middle of its camp. */
  camp: Point2;
}

const metres = (a: Point2, b: Point2): number => Math.hypot(a.x - b.x, a.z - b.z);
/** The camps are farther apart than that, their pairs nearer (m). */
const SAME_CAMP_M = 25;

/** Spawns of the band in the zone. */
const bandSpawns = (content: ContentBundle, band: string) =>
  content.zones[ZONE_ID]!.spawns.flatMap((spawn) =>
    'center' in spawn && content.mobs[spawn.mob]!.ai.pack_call?.band === band ? [spawn] : [],
  );

/** Every pair of the zone, in the order of the content. */
export function pairsOf(content: ContentBundle, band = ASH_BAND): Pair[] {
  const byPlace = new Map<string, { at: Point2; mobs: string[] }>();
  for (const { center, mob } of bandSpawns(content, band)) {
    const key = `${center.x}|${center.z}`;
    const pair = byPlace.get(key) ?? { at: { x: center.x, z: center.z }, mobs: [] };
    pair.mobs.push(mob);
    byPlace.set(key, pair);
  }
  const all = [...byPlace.values()];
  return all.map(({ at, mobs }) => {
    if (mobs.length !== 2) throw new Error(`(${at.x}, ${at.z}): ${mobs.length} people`);
    const camp = all.filter((other) => metres(other.at, at) < SAME_CAMP_M);
    const sum = (of: (p: Point2) => number) =>
      camp.reduce((total, other) => total + of(other.at), 0) / camp.length;
    return { at, mobs: [mobs[0]!, mobs[1]!], camp: { x: sum((p) => p.x), z: sum((p) => p.z) } };
  });
}

/** Only the three camps, everything else as it is. */
export function campsOnly(content: ContentBundle, band = ASH_BAND): ContentBundle {
  const zone = content.zones[ZONE_ID]!;
  const camps: Zone = { ...zone, spawns: bandSpawns(content, band) };
  return { ...content, zones: { ...content.zones, [ZONE_ID]: camps } };
}

export interface CampFight {
  content: ContentBundle;
  pair: Pair;
  classId: string;
  level: number;
  gear: GearTier['name'];
  seed: number;
  draughts?: number;
  dodge?: number;
  /** P6: a lent answer, absent = the class as it is. */
  answer?: AnswerNow;
  /** Whose camps, absent = the Popeláři. */
  band?: string;
}
export interface CampResult {
  won: boolean;
  seconds: number;
  hpLeft: number;
  drank: boolean;
  /** Most people who fought him at the same time. */
  most: number;
  marks: number;
  marked: number;
}

/** A spot in front of the pair, seen from outside of the camp; another one with every seed. */
function approach(content: ContentBundle, { at, camp }: Pair, seed: number): Point2 {
  const grid = navGridFor(content, ZONE_ID);
  const outward = Math.atan2(at.x - camp.x, at.z - camp.z);
  for (let i = 0; i < 16; i++) {
    const angle = outward + SPREAD * (((seed * 7 + i * 5) % 16) / 7.5 - 1);
    const x = at.x + LOOK_M * Math.sin(angle);
    const z = at.z + LOOK_M * Math.cos(angle);
    if (nearestWalkable(grid, x, z, 0) && hasLineOfSight(grid, at, { x, z })) return { x, z };
  }
  throw new Error(`nobody sees the pair at (${at.x}, ${at.z}) from outside`);
}

/** The camps with one player at `at`; nobody has seen him yet. */
export function enterCamps(
  { content, classId, level, gear, seed, draughts = 1, band }: Omit<CampFight, 'pair' | 'dodge'>,
  at: Point2,
): { sim: Simulation; player: EntityId } {
  const camps = campsOnly(content, band);
  const sim = createTestSimulation({ modules: GAME_MODULES, seed, content: camps });
  autoCommitInventory(sim);
  const tier = GEAR_TIERS.find(({ name }) => name === gear)!;
  const items = [
    ...tierSet(content, tier, classId as ClassId).map((item) => ({
      slot: `equip:${item.slot!}`,
      instanceId: `worn-${item.slot!}`,
      itemId: item.id,
      qty: 1,
    })),
    ...(draughts > 0
      ? [{ slot: 'bag:0', instanceId: 'draught', itemId: DRAUGHT, qty: draughts }]
      : []),
  ];
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE_ID } });
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId: 'hero',
      name: 'Zkouška',
      classId,
      zoneId: ZONE_ID,
      position: { ...at, heading: 0 },
      progress: { level, xp: 0, sp: 0 },
      inventory: { revision: 1, currency: 0, items },
    },
  });
  for (const { command, result } of sim.step().commands) {
    if (!result.ok) throw new Error(`${command.type}: ${result.reason}`);
  }
  const player = findPlayerEntity(sim.world, 'hero')!;
  // He walked there: no shelter of an arrival.
  sim.world.remove(player, HazardShelter);
  return { sim, player };
}

/** Everybody who lives at the pair, dead or alive, the weaker one first. */
export function peopleAt({ world }: Simulation, { at }: Pair): EntityId[] {
  const maxHp = (entity: EntityId) => world.require(entity, Health).maxHp;
  return world
    .query(Mob)
    .filter((entity) => {
      const { homeX, homeZ } = world.require(entity, Mob);
      return metres({ x: homeX, z: homeZ }, at) < 2;
    })
    .sort((a, b) => maxHp(a) - maxHp(b));
}

/** Everybody who fights the player now. */
export const attackersOf = ({ world }: Simulation, player: EntityId): EntityId[] =>
  world
    .query(Mob)
    .filter((mob) => !world.has(mob, Dead) && autoAttackTargetOf(world, mob) === player);

export function campFight(options: CampFight): CampResult {
  const { content, pair, classId, level, seed, draughts = 1, dodge = 0.8 } = options;
  const { sim, player } = enterCamps(options, approach(content, pair, seed));
  const { world } = sim;
  // They stroll for a while, so that no fight begins on the same two spots.
  for (let i = 0; i < 40 + ((seed * 13) % 50); i++) sim.step();
  const foes = peopleAt(sim, pair);
  const buttons = buttonsOf(content, classId, level, undefined, options.answer);
  if (options.answer) {
    const payload: BranchLendPayload = { entity: player, ...options.answer };
    sim.enqueue({ type: BRANCHES_COMMANDS.lend, actor: null, payload });
  }
  const hand = HANDS[classId]!;
  const dodger = new Dodger(sim, player, dodge, seed);
  const startMs = sim.clock.nowMs;
  let left = draughts;
  let drinkAgainMs = 0;
  let target: EntityId | null = null;
  let [most, marks, marked] = [0, 0, 0];
  sim.bus.on('marks.ended', ({ source, result, hit }) => {
    if (source === player || result !== 'landed') return;
    marks += 1;
    if (hit.includes(player)) marked += 1;
  });
  const end = (won: boolean): CampResult => {
    const { hp, maxHp } = world.require(player, Health);
    return {
      won,
      seconds: (sim.clock.nowMs - startMs) / 1000,
      hpLeft: hp / maxHp,
      drank: left < draughts,
      most,
      marks,
      marked,
    };
  };
  const isUp = (entity: EntityId) => world.exists(entity) && !world.has(entity, Dead);
  while (sim.clock.nowMs - startMs < FIGHT_LIMIT_S * 1000) {
    const attackers = attackersOf(sim, player);
    most = Math.max(most, attackers.length);
    // The two first, then whoever else came.
    const next = foes.find(isUp) ?? attackers[0];
    if (next === undefined) return end(true);
    const { hp, maxHp } = world.require(player, Health);
    if (left > 0 && sim.clock.nowMs >= drinkAgainMs && hp / maxHp < hand.drinkBelow) {
      left -= 1;
      drinkAgainMs = sim.clock.nowMs + 1000 * content.balance.inventory.use_cooldown_s + 200;
      const payload = { instanceId: 'draught' };
      sim.enqueue({ type: INVENTORY_COMMANDS.use, actor: player, payload });
    }
    if (!holdsMark(sim, player, buttons, dodger) && !dodger.act()) {
      const own = world.require(player, Position);
      const button = nextButton({
        sim,
        player,
        target: next,
        mob: content.mobs[world.require(next, Mob).templateId]!,
        buttons,
        foes: attackers.map((mob) => metres(own, world.require(mob, Position))),
        reads: true,
      });
      if (button) {
        const payload = {
          skillId: pressedOf(button),
          targetId: button.on === 'self' ? player : next,
        };
        sim.enqueue({ type: SKILLS_COMMANDS.use, actor: player, payload });
      } else if (classId === 'class.warden' && target !== next) {
        target = next;
        sim.enqueue({ type: COMBAT_COMMANDS.attack, actor: player, payload: { entityId: next } });
      }
    }
    sim.step();
    if (world.has(player, Dead)) return end(false);
  }
  return end(false);
}
