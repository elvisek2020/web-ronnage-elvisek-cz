/**
 * One fight of a careful player against one mob at its real place, in the real simulation: used by the gates of the main
 * line (foreman.test.ts) and by the fights on ground that hurts (crater.test.ts, M4.18). Real content and GAME_MODULES; only
 * the other mobs of the place are left out (they are killed or pulled away first).
 */
import type { ContentBundle, Mob as MobTemplate, Zone } from '@ronnage/content-schema';
import {
  applyDamage,
  autoAttackTargetOf,
  BRANCHES_COMMANDS,
  type BranchLendPayload,
  burningOn,
  castingOf,
  COMBAT_COMMANDS,
  Dead,
  effectsOf,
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
  isStrongMob,
  Mana,
  Mob,
  MOVEMENT_COMMANDS,
  navGridFor,
  nearestWalkable,
  Position,
  PRESENCE_COMMANDS,
  runesOn,
  SkillCooldowns,
  SkillMemory,
  SKILLS_COMMANDS,
  SPAWN_COMMANDS,
  targetRefusal,
  type EntityId,
  type Point2,
  type Simulation,
} from '@ronnage/sim';
import { FIRST_SKILLS, type AnswerNow, type BuckleSteps } from '@ronnage/shared';
import { autoCommitInventory, contextOf, createTestSimulation } from '@ronnage/sim/testing';
import { holdsMark, withAnswer } from './answers-hands';
import { type Button, type Moment, pressedOf } from './buttons';
import { ANSWER_MS, Dodger, hostileMarks } from './dodge';
import { GEAR_TIERS, tierSet, type GearTier } from './economy';

const DRAUGHT = 'item.grand_healing_draught';
const FIGHT_LIMIT_S = 180;

export { pressedOf, type Button };

/** What a careful player presses, most urgent first; what the level does not know yet is left out (`buttonsOf`). */
export const HANDS: Readonly<
  Record<string, { distance: number; drinkBelow: number; buttons: Button[] }>
> = {
  'class.warden': {
    distance: 1.6,
    drinkBelow: 0.45,
    buttons: [
      { skill: 'skill.second_wind', on: 'self', below: 0.8 },
      { skill: 'skill.firm_stance', on: 'self', below: 0.7 },
      { skill: 'skill.iron_skin', on: 'self' },
      { skill: 'skill.watch_oath', on: 'self', big: true },
      { skill: 'skill.finisher', on: 'mob' },
      { skill: 'skill.sweep', on: 'self', foes: 2 },
      { skill: 'skill.shield_knock', on: 'mob', mana: 0.4, dear: true },
      { skill: 'skill.charge', on: 'mob', mana: 0.4, dear: true },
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
      { skill: 'skill.rune_shield', on: 'self', below: 0.75, dear: true },
      { skill: 'skill.ward_rune', on: 'self' },
      { skill: 'skill.snare_rune', on: 'self', foes: 2, near: 8 },
      { skill: 'skill.rune_step', on: 'self', below: 0.6, near: 3, dear: true },
      { skill: 'skill.stone_choir', on: 'mob', big: true, near: 4, mana: 0.4, dear: true },
      { skill: 'skill.chain_spark', on: 'mob', foes: 2 },
      { skill: 'skill.hush_rune', on: 'mob', mana: 0.4, dear: true },
      { skill: 'skill.frost_rune', on: 'mob' },
      { skill: 'skill.rune_burst', on: 'mob' },
      { skill: 'skill.spark_rune', on: 'mob' },
    ],
  },
};

/** What the player of a fight knows when he looks for his next button. */
export interface Hands {
  sim: Simulation;
  player: EntityId;
  target: EntityId;
  /** Template of the enemies. */
  mob: MobTemplate;
  buttons: readonly Button[];
  /** Distances (m) to all who attack him. */
  foes: readonly number[];
  /** He reads casts: he breaks what can be broken and keeps his interrupt for it (but see `dear`: a mark he just leaves). */
  reads: boolean;
  /** R3: he and his people; absent = he alone. */
  people?: readonly EntityId[];
}

const shareOf = ({ world }: Simulation, entity: EntityId): number => {
  const health = world.exists(entity) ? world.get(entity, Health) : undefined;
  return health ? health.hp / health.maxHp : 0;
};

/** R3: what the buttons of a branch ask for. */
function momentOf({ sim, player, target, foes, mob, buttons, reads, people }: Hands): Moment {
  const { world, content, clock } = sim;
  const damage = (key: 'per_absorbed' | 'per_rune') =>
    buttons
      .flatMap(({ skill }) => content.skills[skill]!.effects)
      .flatMap((effect) => (effect.kind === 'damage' && effect[key] ? [effect] : []))[0];
  const absorbed = damage('per_absorbed')?.per_absorbed;
  const runes = damage('per_rune')?.per_rune;
  const taken = (world.get(player, SkillMemory)?.absorbed ?? [])
    .filter(({ atMs }) => clock.nowMs - atMs <= 1000 * (absorbed?.within_s ?? 0))
    .reduce((sum, { points }) => sum + points, 0);
  const bolt = buttons.find(({ skill }) => skill === 'skill.lightning');
  const cooldown = bolt && world.get(player, SkillCooldowns)?.bySkill[pressedOf(bolt)];
  return {
    foes: foes.length,
    foeShare: shareOf(sim, target),
    ownShare: shareOf(sim, player),
    weakestShare: Math.min(...(people ?? [player]).map((one) => shareOf(sim, one))),
    isStrong: isStrongMob(mob),
    reads,
    absorbed: Math.min(absorbed?.cap ?? 0, taken),
    runes: runes ? runesOn(sim, player, target, runes) : 0,
    sinceBoltMs: cooldown ? clock.nowMs - (cooldown.readyAtMs - cooldown.totalMs) : Infinity,
    farthestM: Math.max(0, ...foes),
    bleeds: effectsOf(world, target).some(
      ({ kind, source }) => kind === 'dot' && source === player,
    ),
    mp: world.get(player, Mana)?.mp ?? 0,
    friends: (people ?? [player]).length - 1,
  };
}

/** The most urgent button that can be pressed now, undefined when none. */
export function nextButton(hands: Hands): Button | undefined {
  const { sim, player, target, mob, buttons, foes: attackers, reads } = hands;
  const { world, content, clock } = sim;
  if (castingOf(world, player)) return undefined;
  const isStrong = isStrongMob(mob);
  const { hp, maxHp } = world.require(player, Health);
  const { mp, maxMp } = world.require(player, Mana);
  const isBreaker = ({ skill }: Button) =>
    content.skills[skill]!.effects.some(({ kind }) => kind === 'interrupt');
  const canBreak = (skill: string) => content.skills[skill]?.interruptible === true;
  const moment = buttons.some(({ when }) => when) ? momentOf(hands) : undefined;
  const ready = (button: Button) => {
    const { skill, dear, on, big } = button;
    return (
      !(dear && mob.rank === 'rare') &&
      !(big && !isStrong && attackers.length < 2) &&
      !(on === 'mob' && targetRefusal(sim, player, content.skills[skill]!, target) !== null) &&
      mp >= content.skills[skill]!.mp_cost &&
      isSkillReady(world, player, pressedOf(button), clock.nowMs)
    );
  };
  const cast = castingOf(world, target);
  if (reads && cast && canBreak(cast.skillId) && clock.nowMs - cast.startedMs >= ANSWER_MS) {
    const breaker = buttons.find((button) => isBreaker(button) && ready(button));
    if (breaker) return breaker;
  }
  const [own, foe] = [world.require(player, Position), world.get(target, Position)];
  const away = foe ? Math.hypot(own.x - foe.x, own.z - foe.z) : 0;
  // A skill from too far walks there: not back into a mark.
  const isMarked = reads && hostileMarks(world).length > 0;
  const keepsBreaker = reads && mob.skills.some(canBreak);
  return buttons.find((button) => {
    const { below = 2, foes = 0, near = Infinity, mana = 0 } = button;
    return (
      hp / maxHp < below &&
      mp / maxMp > mana &&
      !(keepsBreaker && isBreaker(button)) &&
      (!button.when || button.when(moment!)) &&
      !(isMarked && button.on === 'mob' && away > content.skills[button.skill]!.range_m) &&
      attackers.length >= foes &&
      (near === Infinity || attackers.some((m) => m <= near)) &&
      ready(button)
    );
  });
}

/** How many skills of its list a class had: before R2.1, and with R2.1. */
export const OLD_KIT = FIRST_SKILLS;
export const R21_KIT = 8;

/** The buttons of a class at a level. `kit` = only so many skills from the beginning of its list; R3: `answer` = with these forms. */
export function buttonsOf(
  content: ContentBundle,
  classId: string,
  level: number,
  kit?: number,
  answer: AnswerNow | null = null,
): Button[] {
  const known = content.classes[classId]!.skills.slice(0, kit);
  const isKnown = (button: Button): boolean => {
    const skill = pressedOf(button);
    return known.some((id) => id === skill) && content.skills[skill]!.level_required <= level;
  };
  return withAnswer(content, classId, HANDS[classId]!.buttons, answer).filter(isKnown);
}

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
  /** R2.1: the skills the player has on the bar (`buttonsOf`). */
  kit?: number;
  /** R2.1: all of them attack from the first moment. */
  pulled?: boolean;
  /**
   * R2.1: the share of marks on the ground the player leaves (`Dodger`, 0 to 1); he also interrupts what can be interrupted. Absent
   * = stands still and reads nothing.
   */
  dodge?: number;
  /** P6: a lent answer, absent = the class as it is. */
  answer?: AnswerNow;
  /** V3: steps of his buckles (they count only while `balance.buckles` of `content` is on). */
  buckles?: BuckleSteps;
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
  /** Mana left, 0 to 1. */
  mpLeft: number;
  /** Health all blows took from the player. */
  taken: number;
  /** Marks that landed, and how many of them hit him. */
  marks: number;
  marked: number;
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

/** An open spot well out of reach of somebody who is held, straight away from him or as nearly so as walls allow. */
function awayFrom(
  content: ContentBundle,
  zoneId: string,
  from: Point2,
  foe: Point2,
): Point2 | null {
  const grid = navGridFor(content, zoneId);
  const straight = Math.atan2(from.x - foe.x, from.z - foe.z);
  for (const turn of [0, 0.5, -0.5, 1, -1, 1.5, -1.5]) {
    const x = from.x + 9 * Math.sin(straight + turn);
    const z = from.z + 9 * Math.cos(straight + turn);
    if (nearestWalkable(grid, x, z, 0) && hasLineOfSight(grid, from, { x, z })) return { x, z };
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
  const buttons = buttonsOf(content, classId, level, options.kit, options.answer);
  const tier = GEAR_TIERS.find(({ name }) => name === options.gear)!;
  const items = [
    ...tierSet(content, tier, classId as 'class.warden').map((item) => ({
      slot: `equip:${item.slot!}`,
      instanceId: `worn-${item.slot!}`,
      itemId: item.id,
      qty: 1,
    })),
    ...(draughts > 0
      ? [{ slot: 'bag:0', instanceId: 'draught', itemId: DRAUGHT, qty: draughts }]
      : []),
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
      inventory: { revision: 1, currency: 0, items, buckles: options.buckles },
    },
  });
  for (const { command, result } of sim.step().commands) {
    if (!result.ok) throw new Error(`${command.type}: ${result.reason}`);
  }
  const player = findPlayerEntity(world, 'hero')!;
  // He walked there: no shelter of an arrival, neither from the ground nor from marks.
  world.remove(player, HazardShelter);
  if (options.answer) {
    const payload: BranchLendPayload = { entity: player, ...options.answer };
    // Counts from the first step of the fight.
    sim.enqueue({ type: BRANCHES_COMMANDS.lend, actor: null, payload });
  }
  const mobs = world.query(Mob);
  const standing = () => mobs.filter((mob) => world.exists(mob) && !world.has(mob, Dead));
  const attackers = () => standing().filter((mob) => autoAttackTargetOf(world, mob) === player);
  const distanceTo = (mob: EntityId) => {
    const [a, b] = [world.require(player, Position), world.require(mob, Position)];
    return Math.hypot(a.x - b.x, a.z - b.z);
  };
  if (options.pulled) for (const mob of mobs) applyDamage(contextOf(sim), mob, 1, player);
  let target = mobs[0]!;
  const mpShare = () => {
    const { mp, maxMp } = world.require(player, Mana);
    return mp / maxMp;
  };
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
  let taken = 0;
  let marks = 0;
  let marked = 0;
  sim.bus.on('vitals.damaged', ({ entity, amount }) => {
    if (entity === player) taken += amount;
  });
  sim.bus.on('marks.ended', ({ source, result, hit }) => {
    if (source === player || result !== 'landed') return;
    marks += 1;
    if (hit.includes(player)) marked += 1;
  });
  const dodger = options.dodge === undefined ? null : new Dodger(sim, player, options.dodge, seed);
  // R2.1: whoever caught somebody in the own trap walks away from it before going on.
  // One that strikes again (R2.2) is no trap, he stays and goes on.
  let isStepBackDue = false;
  let steppingBackUntilMs = 0;
  sim.bus.on('marks.ended', ({ source, result, skillId }) => {
    const isTrap = content.skills[skillId]?.ground?.arm_s !== undefined;
    isStepBackDue ||= source === player && result === 'landed' && isTrap;
  });
  while (sim.clock.nowMs - startMs < FIGHT_LIMIT_S * 1000) {
    const { hp, maxHp } = world.require(player, Health);
    if (left > 0 && sim.clock.nowMs >= drinkAgainMs && hp / maxHp < hand.drinkBelow) {
      left -= 1;
      drinkAgainMs = sim.clock.nowMs + 1000 * content.balance.inventory.use_cooldown_s + 200;
      const payload = { instanceId: 'draught' };
      sim.enqueue({ type: INVENTORY_COMMANDS.use, actor: player, payload });
    }
    if (holdsMark(sim, player, buttons, dodger) || dodger?.act()) {
      sim.step();
      continue;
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
    if (isStepBackDue && !castingOf(world, player)) {
      isStepBackDue = false;
      const spot = awayFrom(
        content,
        zone.id,
        world.require(player, Position),
        world.require(target, Position),
      );
      if (spot) {
        steppingBackUntilMs = nowMs + 2500;
        sim.enqueue({
          type: MOVEMENT_COMMANDS.moveTo,
          actor: player,
          payload: { ...spot, seq: 1 },
        });
        sim.step();
        continue;
      }
    }
    if (nowMs < steppingBackUntilMs && isMoving(world, player)) {
      sim.step();
      continue;
    }
    const foes = attackers().map(distanceTo);
    const button = nextButton({ sim, player, target, mob, buttons, foes, reads: dodger !== null });
    if (button) {
      const targetId = button.on === 'self' ? player : target;
      const payload = { skillId: pressedOf(button), targetId };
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
        mpLeft: mpShare(),
        taken,
        marks,
        marked,
      };
    }
  }
  return {
    won: false,
    seconds: FIGHT_LIMIT_S,
    hpLeft: 0,
    drank: left < draughts,
    burns,
    mpLeft: mpShare(),
    taken,
    marks,
    marked,
  };
}
