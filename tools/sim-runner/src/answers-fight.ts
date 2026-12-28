/**
 * R3 (docs/milestones/R3.md §7.1): fights in the open world with and without an answer: one to eight creatures at once, or a strong one,
 * against one to three characters of any level. Real content, GAME_MODULES and hands of duel.ts; unlike there a mage uses his auto-attack,
 * as a person does, and long cooldowns may run on from the fight before (`turnS`).
 */
import type { BranchRuleKind, ClassId, ContentBundle, Item } from '@ronnage/content-schema';
import type { AnswerNow } from '@ronnage/shared';
import {
  applyDamage,
  applyEffect,
  autoAttackTargetOf,
  BRANCHES_COMMANDS,
  type BranchLendPayload,
  castingOf,
  COMBAT_COMMANDS,
  Dead,
  delaySwing,
  findPlayerEntity,
  GAME_MODULES,
  hasLineOfSight,
  HazardShelter,
  Health,
  INVENTORY_COMMANDS,
  isMoving,
  Mana,
  Mob,
  MOVEMENT_COMMANDS,
  navGridFor,
  nearestWalkable,
  Position,
  PRESENCE_COMMANDS,
  SkillCooldowns,
  SKILLS_COMMANDS,
  SPAWN_COMMANDS,
  type EntityId,
  type Point2,
  type Simulation,
} from '@ronnage/sim';
import { autoCommitInventory, contextOf, createTestSimulation } from '@ronnage/sim/testing';
import { type HandStyle, holdsMark, inStyle, ranksInHand } from './answers-hands';
import { type RuleCounts, watchRules } from './answers-rules';
import { Dodger } from './dodge';
import { buttonsOf, HANDS, nextButton, pressedOf } from './duel';
import { BETWEEN_FIGHTS_S, GEAR_TIERS, tierSet, wearable, type GearTier } from './economy';
import { createSkillInvariants } from './invariants';
import { placesOf } from './party';
import { wearOf, type Wear } from './wear';

const ZONE = 'zone.greenhollow';
const DRAUGHT = 'item.grand_healing_draught';
const DRAUGHT_EVERY = 200;
const DIRECTIONS = 32;
/** P6: beside a friend, for a light of five metres (m). */
const BESIDE_M = 3.5;
/** Middles tried around the place of the creature when a rock stands where somebody should. */
const SHIFTS = [
  [0, 0],
  [4, 0],
  [-4, 0],
  [0, 4],
  [0, -4],
  [7, 7],
  [-7, -7],
] as const;
/** Heals pressed on whoever has the least health of his people. */
const FOR_FRIENDS: ReadonlySet<string> = new Set(['skill.mending_rune']);

export interface Fighter {
  classId: string;
  answer?: AnswerNow;
  /** Default 20. */
  level?: number;
  /** `keeper` = the five pieces of the last keeper with weapon and off-hand of beacon; default beacon. */
  gear?: GearTier['name'] | 'keeper' | 'none';
  /** P6: the clothes of `wear.ts` instead: there `keeper` has both pieces of the ninth voice. */
  wear?: Wear;
  /** P6: how he presses, absent = `careful`. */
  hand?: HandStyle;
}

export interface AnswerFight {
  content: ContentBundle;
  mob: string;
  /** Default 1. */
  count?: number;
  party: readonly Fighter[];
  seed: number;
  /** Grand healing draughts of everybody, default none. */
  draughts?: number;
  /** The share of marks everybody reads (`Dodger`); absent = nobody looks. */
  dodge?: number;
  /** P6: how far from the creatures everybody begins (m); absent = where the class fights. */
  startM?: number;
  /** P6: the first creature is staggered once by somebody else as soon as it bleeds. */
  staggersFirst?: true;
  /** One fight of an evening takes so long (s): cooldowns longer than that still run from one of the fights before. */
  turnS?: number;
  limitS?: number;
}

export interface AnswerFightResult {
  won: boolean;
  seconds: number;
  alive: number;
  /** Does the last of the party stand at the end, and how much health was taken from him. */
  lastStands: boolean;
  lastTaken: number;
  /** Mean health and mana of all, 0 for a fallen one. */
  hpLeft: number;
  mpLeft: number;
  /** Uses by skill id (forms), of all. */
  uses: Record<string, number>;
  /** Creatures staggered by a mark that went into a shield. */
  held: number;
  /** Times a wound gave its buttons back. */
  readied: number;
  /** P6: how often each rule of the ranks IV to VI happened. */
  rules: RuleCounts;
}

/** What somebody wears (see `Fighter.gear`). */
export function gearOf(
  content: ContentBundle,
  classId: string,
  gear: NonNullable<Fighter['gear']>,
): Item[] {
  if (gear === 'none') return [];
  const name = gear === 'keeper' ? 'beacon' : gear;
  const worn = tierSet(
    content,
    GEAR_TIERS.find((tier) => tier.name === name)!,
    classId as ClassId,
  );
  if (gear !== 'keeper') return worn;
  const keeper = Object.values(content.items).filter(
    (item) => item.look === 'keeper' && wearable(item, classId as ClassId),
  );
  return worn.map((item) => keeper.find(({ slot }) => slot === item.slot) ?? item);
}

/** The creatures on one of their real places and a clear spot for everybody. */
function arena({ content, mob, count = 1, party, seed, startM }: AnswerFight) {
  const zone = content.zones[ZONE]!;
  const grid = navGridFor(content, ZONE);
  const places = placesOf(content, ZONE, mob);
  const middle = places[seed % places.length]!;
  for (const [dx, dz] of SHIFTS) {
    const at = nearestWalkable(grid, middle.x + dx, middle.z + dz, 8);
    if (!at) continue;
    const taken = new Set<number>();
    const spots = party.flatMap(({ classId }): Point2[] => {
      const distance = startM ?? HANDS[classId]!.distance;
      for (let i = 0; i < DIRECTIONS; i++) {
        const j = (i + 5 * seed) % DIRECTIONS;
        if (taken.has(j)) continue;
        const angle = (2 * Math.PI * j) / DIRECTIONS;
        const spot = { x: at.x + distance * Math.sin(angle), z: at.z + distance * Math.cos(angle) };
        if (!nearestWalkable(grid, spot.x, spot.z, 0) || !hasLineOfSight(grid, at, spot)) continue;
        for (let k = -2; k <= 2; k++) taken.add((j + k + DIRECTIONS) % DIRECTIONS);
        return [spot];
      }
      return [];
    });
    if (spots.length < party.length) continue;
    const solo = {
      ...zone,
      spawns: [{ mob: content.mobs[mob]!.id, count, center: at, radius: 0 }],
    };
    return { spots, content: { ...content, zones: { ...content.zones, [ZONE]: solo } } };
  }
  throw new Error(`${mob}: no place for ${party.length}`);
}

/** Cooldowns longer than a fight still run from one of the fights before. */
function runningCooldowns(
  sim: Simulation,
  buttons: ReturnType<typeof buttonsOf>,
  order: readonly string[],
  { seed, turnS = 0 }: AnswerFight,
): SkillCooldowns {
  const bySkill: SkillCooldowns['bySkill'] = {};
  for (const button of buttons) {
    const cooldownS = sim.content.skills[button.skill]!.cooldown_s;
    const fights = Math.ceil(cooldownS / turnS);
    if (fights <= 1) continue;
    const place = pressedOf(button);
    const ago = 1 + ((seed * 7 + order.indexOf(place) * 3) % fights);
    const leftS = cooldownS - ago * turnS;
    if (leftS <= 0) continue;
    bySkill[place] = { readyAtMs: sim.clock.nowMs + leftS * 1000, totalMs: cooldownS * 1000 };
  }
  return { gcdUntilMs: 0, gcdTotalMs: 0, bySkill };
}

export function answerFight(options: AnswerFight): AnswerFightResult {
  const { party, seed, draughts = 0, dodge, limitS = 240, turnS } = options;
  const { spots, content } = arena(options);
  const mob = content.mobs[options.mob]!;
  const grid = navGridFor(content, ZONE);
  const sim = createTestSimulation({ modules: GAME_MODULES, seed, content });
  autoCommitInventory(sim);
  const { world, clock } = sim;
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE } });
  party.forEach(({ classId, level = 20, gear = 'beacon', wear }, i) =>
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        characterId: `hero-${i}`,
        name: `Zkouska${'abc'[i]}`,
        classId,
        zoneId: ZONE,
        position: { ...spots[i]!, heading: 0 },
        progress: { level, xp: 0, sp: 0 },
        inventory: {
          revision: 1,
          currency: 0,
          items: [
            ...(wear
              ? wearOf(content, classId as ClassId, wear)
              : gearOf(content, classId, gear)
            ).map((item) => ({
              slot: `equip:${item.slot!}`,
              instanceId: `worn-${i}-${item.slot!}`,
              itemId: item.id,
              qty: 1,
            })),
            ...(draughts > 0
              ? [{ slot: 'bag:0', instanceId: `draught-${i}`, itemId: DRAUGHT, qty: draughts }]
              : []),
          ],
        },
      },
    }),
  );
  const invariants = createSkillInvariants(content);
  const step = (): void => {
    const report = sim.step();
    for (const { command, result } of report.commands) {
      const isSetup = command.actor === null;
      if (isSetup && !result.ok) throw new Error(`${command.type}: ${result.reason}`);
    }
    for (const invariant of invariants) {
      const problem = invariant.check(sim, report);
      if (problem !== null) throw new Error(`${invariant.id} at ${report.nowMs} ms: ${problem}`);
    }
  };
  step();
  const people = party.map((_, i) => findPlayerEntity(world, `hero-${i}`)!);
  party.forEach(({ answer }, i) => {
    // They walked there: no shelter of an arrival.
    world.remove(people[i]!, HazardShelter);
    if (!answer) return;
    const payload: BranchLendPayload = { entity: people[i]!, ...answer };
    // Counts from the first step of the fight; a step of its own would give the creatures time to look around for somebody else.
    sim.enqueue({ type: BRANCHES_COMMANDS.lend, actor: null, payload });
  });
  const members = party.map(({ classId, answer, level = 20, hand: style = 'careful' }, i) => {
    const entity = people[i]!;
    const known = answer && ranksInHand(answer, style);
    const buttons = inStyle(buttonsOf(content, classId, level, undefined, known), style);
    if (turnS !== undefined) {
      const order = content.classes[classId]!.skills;
      world.add(entity, SkillCooldowns, runningCooldowns(sim, buttons, order, options));
    }
    return {
      ...{ entity, buttons, hand: HANDS[classId]!, bottle: `draught-${i}`, left: draughts },
      dodger: dodge === undefined ? null : new Dodger(sim, entity, dodge, 10 * seed + i),
      ...{ drinkAgainMs: 0, isStriking: false, isStepBackDue: false, stepsBackUntilMs: 0 },
      ...{ taken: 0, walksToFriendUntilMs: 0 },
    };
  });

  const holders = new Set(
    Object.values(content.skills)
      .filter(({ effects }) => effects.some((one) => one.kind === 'shield' && one.holds))
      .map(({ id }): string => id),
  );
  const result = {
    ...{ uses: {} as Record<string, number>, held: 0, readied: 0 },
    rules: watchRules(sim, people),
  };
  const memberOf = (entity: EntityId | null) => members.find((member) => member.entity === entity);
  sim.bus.on('vitals.damaged', ({ entity, amount }) => {
    const member = memberOf(entity);
    if (member) member.taken += amount;
  });
  sim.bus.on('skills.used', ({ entity, skillId }) => {
    if (memberOf(entity)) result.uses[skillId] = (result.uses[skillId] ?? 0) + 1;
  });
  sim.bus.on('effects.applied', ({ kind, skillId }) => {
    if (kind === 'debuff' && holders.has(skillId)) result.held += 1;
  });
  sim.bus.on('effects.bearer_down', () => (result.readied += 1));
  // Whoever caught somebody in the own trap walks away from it before going on; P6: so does who lit a light beside a friend, it goes on for both.
  sim.bus.on('marks.ended', ({ source, result: end, skillId }) => {
    const member = memberOf(source);
    const isTrap = content.skills[skillId]?.ground?.arm_s !== undefined;
    const isLeft = member?.buttons.some((one) => one.besideFriend && one.skill === skillId);
    const isDone = isTrap || (isLeft === true && members.length > 1);
    if (member && isDone && end === 'landed') member.isStepBackDue = true;
  });

  let isStaggerDue = options.staggersFirst === true;
  sim.bus.on('effects.applied', ({ entity, kind }) => {
    if (kind !== 'dot' || entity !== mobs[0] || !isStaggerDue) return;
    isStaggerDue = false;
    applyEffect(contextOf(sim), entity, {
      ...{ skillId: 'skill.shield_knock', index: 1, kind: 'debuff', source: null, stagger: true },
      ...{ durationMs: 1000, modifiers: [], root: false, perTick: 0, ticks: 0, intervalMs: 0 },
    });
    delaySwing(contextOf(sim), entity, clock.nowMs + 1000);
  });

  const positionOf = (entity: EntityId): Point2 => world.require(entity, Position);
  const distance = (a: EntityId, b: EntityId): number => {
    const [from, to] = [positionOf(a), positionOf(b)];
    return Math.hypot(from.x - to.x, from.z - to.z);
  };
  const shareOf = (entity: EntityId): number => {
    const { hp, maxHp } = world.require(entity, Health);
    return hp / maxHp;
  };
  const isUp = ({ entity }: { entity: EntityId }): boolean => !world.has(entity, Dead);
  const mobs = world.query(Mob);
  const standing = () => mobs.filter((one) => world.exists(one) && !world.has(one, Dead));
  for (const one of mobs) applyDamage(contextOf(sim), one, 1, people[0]!);
  let target = mobs[0]!;
  const startMs = clock.nowMs;
  const end = (won: boolean): AnswerFightResult => {
    const mean = (of: (member: (typeof members)[number]) => number) =>
      members.reduce((sum, member) => sum + of(member), 0) / members.length;
    const last = members.at(-1)!;
    return {
      ...result,
      won,
      seconds: (clock.nowMs - startMs) / 1000,
      alive: members.filter(isUp).length,
      lastStands: isUp(last),
      lastTaken: last.taken,
      hpLeft: mean((member) => (isUp(member) ? shareOf(member.entity) : 0)),
      mpLeft: mean(({ entity }) => {
        const { mp, maxMp } = world.require(entity, Mana);
        return mp / maxMp;
      }),
    };
  };

  /** P6: a light that stays with whoever it has reached is lit beside the nearest friend. True = he is on his way there. */
  const goesToFriend = (member: (typeof members)[number]): boolean => {
    const { entity } = member;
    const now = clock.nowMs;
    const friend = members
      .filter((one) => one !== member && isUp(one))
      .map((one) => one.entity)
      .sort((a, b) => distance(entity, a) - distance(entity, b))[0];
    if (friend === undefined || distance(entity, friend) <= BESIDE_M) return false;
    if (now < member.walksToFriendUntilMs) return isMoving(world, entity);
    member.walksToFriendUntilMs = now + 5000;
    const [own, his] = [positionOf(entity), positionOf(friend)];
    const share = 1 - (BESIDE_M - 0.5) / distance(entity, friend);
    const to = nearestWalkable(
      grid,
      own.x + (his.x - own.x) * share,
      own.z + (his.z - own.z) * share,
      1,
    );
    if (!to) return false;
    member.isStriking = false;
    const payload = { x: to.x, z: to.z, seq: 1 };
    sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: entity, payload });
    return true;
  };

  /** What one of them does in this step. */
  const act = (member: (typeof members)[number]): void => {
    const { entity, dodger, buttons, hand } = member;
    const now = clock.nowMs;
    if (member.left > 0 && now >= member.drinkAgainMs && shareOf(entity) < hand.drinkBelow) {
      member.left -= 1;
      member.drinkAgainMs = now + 1000 * content.balance.inventory.use_cooldown_s + DRAUGHT_EVERY;
      const payload = { instanceId: member.bottle };
      sim.enqueue({ type: INVENTORY_COMMANDS.use, actor: entity, payload });
    }
    if (holdsMark(sim, entity, buttons, dodger) || dodger?.act()) return;
    if (member.isStepBackDue && !castingOf(world, entity)) {
      member.isStepBackDue = false;
      const [own, foe] = [positionOf(entity), positionOf(target)];
      const straight = Math.atan2(own.x - foe.x, own.z - foe.z);
      const to = [0, 0.5, -0.5, 1, -1, 1.5, -1.5]
        .map((turn) => ({
          x: own.x + 9 * Math.sin(straight + turn),
          z: own.z + 9 * Math.cos(straight + turn),
        }))
        .find(
          (spot) => nearestWalkable(grid, spot.x, spot.z, 0) && hasLineOfSight(grid, own, spot),
        );
      if (to) {
        [member.stepsBackUntilMs, member.isStriking] = [now + 2500, false];
        const payload = { ...to, seq: 1 };
        sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: entity, payload });
        return;
      }
    }
    if (now < member.stepsBackUntilMs && isMoving(world, entity)) return;
    const foes = standing()
      .filter((one) => autoAttackTargetOf(world, one) === entity)
      .map((one) => distance(entity, one));
    const up = members.filter(isUp).map((one) => one.entity);
    const button = nextButton({
      ...{ sim, player: entity, target, mob, buttons, foes },
      ...{ reads: dodger !== null, people: people.filter((one) => world.exists(one)) },
    });
    if (button?.besideFriend && goesToFriend(member)) return;
    if (button) {
      const weakest = [...up].sort((a, b) => shareOf(a) - shareOf(b))[0];
      const isForFriend =
        FOR_FRIENDS.has(button.skill) && weakest !== undefined && distance(entity, weakest) <= 18;
      const targetId = isForFriend ? weakest : button.on === 'self' ? entity : target;
      const payload = { skillId: pressedOf(button), targetId };
      sim.enqueue({ type: SKILLS_COMMANDS.use, actor: entity, payload });
    } else if (!member.isStriking) {
      member.isStriking = true;
      sim.enqueue({ type: COMBAT_COMMANDS.attack, actor: entity, payload: { entityId: target } });
    } else if (
      !castingOf(world, entity) &&
      autoAttackTargetOf(world, entity) === null &&
      !isMoving(world, entity)
    ) {
      member.isStriking = false;
    }
  };

  while (clock.nowMs - startMs < limitS * 1000) {
    for (const member of members) if (isUp(member)) act(member);
    step();
    const left = standing();
    if (left.length === 0) return end(true);
    if (!left.includes(target)) {
      const order = (one: EntityId) =>
        (autoAttackTargetOf(world, one) === null ? 100 : 0) + distance(people[0]!, one);
      target = [...left].sort((a, b) => order(a) - order(b))[0]!;
      for (const member of members) member.isStriking = false;
    }
    if (!members.some(isUp)) return end(false);
  }
  return end(false);
}

export interface AnswerFights {
  fights: number;
  /** Shares 0 to 1. */
  won: number;
  lastStands: number;
  /** Mean of the fights won, of all when none was. */
  seconds: number;
  hpLeft: number;
  mpLeft: number;
  alive: number;
  lastTaken: number;
  held: number;
  readied: number;
  uses: Record<string, number>;
  /** P6: mean of every rule in a fight, and the share of fights in which it happened at all. */
  rules: RuleCounts;
  happened: RuleCounts;
  /** Creatures beaten in an hour: the fight, the way to the next one, sitting until health and mana are back. */
  perHour: number;
}

/** The same fight with the seeds `from + 1` to `from + fights`. */
export function answerFights(
  options: Omit<AnswerFight, 'seed'>,
  fights: number,
  from = 0,
): AnswerFights {
  const all = Array.from({ length: fights }, (_, i) =>
    answerFight({ ...options, seed: from + i + 1 }),
  );
  const mean = (of: (one: AnswerFightResult) => number, some = all) =>
    some.reduce((sum, one) => sum + of(one), 0) / some.length;
  const winners = all.filter(({ won }) => won);
  const { regen } = options.content.balance;
  const [hpLeft, mpLeft] = [mean((one) => one.hpLeft), mean((one) => one.mpLeft)];
  const sits = Math.max(
    (1 - hpLeft) / (regen.player_hp_pct_per_s * regen.sit_factor),
    (1 - mpLeft) / (regen.player_mp_pct_per_s * regen.sit_factor),
  );
  const cycleS = mean((one) => one.seconds) + BETWEEN_FIGHTS_S + sits;
  const won = winners.length / fights;
  const uses: Record<string, number> = {};
  for (const one of all) {
    for (const [id, n] of Object.entries(one.uses)) uses[id] = (uses[id] ?? 0) + n / fights;
  }
  const [rules, happened]: [RuleCounts, RuleCounts] = [{}, {}];
  for (const one of all) {
    for (const [kind, n] of Object.entries(one.rules) as [BranchRuleKind, number][]) {
      rules[kind] = (rules[kind] ?? 0) + n / fights;
      happened[kind] = (happened[kind] ?? 0) + 1 / fights;
    }
  }
  return {
    ...{ fights, won, hpLeft, mpLeft, uses, rules, happened },
    lastStands: mean((one) => Number(one.lastStands)),
    seconds: mean((one) => one.seconds, winners.length > 0 ? winners : all),
    alive: mean((one) => one.alive),
    lastTaken: mean((one) => one.lastTaken),
    held: mean((one) => one.held),
    readied: mean((one) => one.readied),
    perHour: ((options.count ?? 1) * 3600 * won) / cycleS,
  };
}

/** Length of a round of an evening (s): one, two or three creatures at once, as measured for the design of R3. */
export const TURN_S: Readonly<Record<number, number>> = { 1: 27, 2: 42, 3: 60 };
