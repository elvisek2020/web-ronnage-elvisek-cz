/**
 * R2.4 (docs/milestones/R2.md §25, docs/modules/encounters.md): one private fight of a careful player at its real place, in the real
 * simulation, from the first step at the fire to the end. The same hands as in duel.ts; what is new is an arena he must not leave, a
 * creature that walks slowly (a mage keeps away from it), embers he steps off, and a gold cast he breaks as often as he leaves a mark.
 */
import {
  encounterSkillsOf,
  type ContentBundle,
  type Encounter,
  type Item,
  type Zone,
} from '@ronnage/content-schema';
import type { AnswerNow } from '@ronnage/shared';
import {
  BRANCHES_COMMANDS,
  type BranchLendPayload,
  burningOn,
  castingOf,
  COMBAT_COMMANDS,
  createRng,
  ENCOUNTERS_COMMANDS,
  encounterStateOf,
  findPlayerEntity,
  GAME_MODULES,
  hasLineOfSight,
  HazardShelter,
  Health,
  INVENTORY_COMMANDS,
  isMoving,
  isWalkable,
  Mana,
  MOVEMENT_COMMANDS,
  navGridFor,
  nearestWalkable,
  Position,
  PRESENCE_COMMANDS,
  registerEncounterNeed,
  SKILLS_COMMANDS,
  type EntityId,
  type Point2,
  type SimEncounterResult,
  type Simulation,
} from '@ronnage/sim';
import { autoCommitInventory, createTestSimulation } from '@ronnage/sim/testing';
import { holdsMark } from './answers-hands';
import { ANSWER_MS, burningPatches, Dodger, hostileMarks } from './dodge';
import { buttonsOf, HANDS, nextButton, pressedOf } from './duel';
import { GEAR_TIERS, tierSet, type GearTier } from './economy';
import { createEncounterInvariants } from './encounter-invariants';
import { createSkillInvariants } from './invariants';

/** What the hands of a fight with rules of its own see (HN, PV1). */
export interface HandView {
  sim: Simulation;
  player: EntityId;
  guardian: EntityId;
}
/**
 * Before one step: `walks` = they have sent him somewhere, so his attack is over and he begins it anew once they let go of him; `rests` = he does nothing in
 * this step and his attack stays; false = nothing, he fights as ever.
 */
export type Hand = (view: HandView) => 'walks' | 'rests' | false;

const DRAUGHT = 'item.grand_healing_draught';
/** The mage goes away when he comes nearer than this (m), about so far. */
const TOO_NEAR_M = 4.5;
/** Whoever did not notice him coming looks again after this long (ms). */
const LOOKS_AGAIN_MS = 3000;
const RETREAT_M = 9;
/** Mana he keeps for the next gold casts, in uses of the skill that breaks them. */
const BREAKS_KEPT = 3;
/** Plain blows reach so far (m): a mace, a staff. */
const REACH_M = { near: 2.5, far: 10 } as const;
/** He stays so far from the edge of the arena when he walks by himself (m). */
const EDGE_M = 1;

export interface GuardianOptions {
  content: ContentBundle;
  encounterId: string;
  classId: string;
  level: number;
  /** R3: a lent answer, absent = the class as it is. */
  answer?: AnswerNow;
  gear: GearTier['name'];
  /** T2: worn pieces instead of the tier `gear` (`wear.ts`). */
  wear?: readonly Item[];
  seed: number;
  draughts: number;
  /**
   * How well he reads the fight (0 to 1): the share of marks he leaves, a mage also how often he notices in time that the guardian
   * comes near; gold casts he breaks a little more often (design §9.5).
   */
  dodge: number;
  /** V1: how long after the first crack under him he hops to the next crust (ms); absent = when his own is nearly gone. */
  hopsAfterMs?: number;
  /** R3: the skill whose uses are counted (`GuardianFight.uses`). */
  countsUses?: string;
  /** HN, PV1: another draught than the grand one, for the lower levels. */
  draught?: string;
  /** HN, PV1 (ADR 0103): hands for what this fight has beside marks: `first` come before he leaves a mark, `then` after it, both only once it has begun. */
  hands?: { first?: Hand; then?: Hand };
  /** Looks on, for a table by hand. */
  watch?: (sim: Simulation, player: EntityId, guardian: EntityId) => void;
}

export interface GuardianFight {
  result: SimEncounterResult;
  seconds: number;
  /** Phase it ended in, 1 = the first one. */
  phase: number;
  hpLeft: number;
  /** Health of the guardian left, 0 to 1. */
  guardianLeft: number;
  drunk: number;
  mpLeft: number;
  /** Marks that landed and how many of them hit him. */
  marks: number;
  marked: number;
  /** Gold casts and how many he broke. */
  stokes: number;
  broken: number;
  /** R3: how often he used `countsUses`. */
  uses: number;
  /** Health taken by marks, by plain blows and by embers. */
  taken: { marks: number; blows: number; embers: number };
}

/** The arena without anybody else of the zone. */
function emptyZone(content: ContentBundle, { zone }: Encounter): ContentBundle {
  const real = content.zones[zone]!;
  const solo: Zone = { ...real, spawns: [] };
  return { ...content, zones: { ...content.zones, [zone]: solo } };
}

export function guardianFight(options: GuardianOptions): GuardianFight {
  const { content, classId, level, seed, draughts, dodge } = options;
  const encounter = content.encounters![options.encounterId]!;
  const { arena, object, zone: zoneId } = encounter;
  const sim: Simulation = createTestSimulation({
    modules: GAME_MODULES,
    seed,
    content: emptyZone(content, encounter),
  });
  autoCommitInventory(sim);
  const { world, clock } = sim;
  registerEncounterNeed(world, () => true);
  const hand = HANDS[classId]!;
  const isMage = hand.distance > TOO_NEAR_M;
  // R3: a fight that lends an answer counts before the own one.
  const { lends } = encounter;
  const answer = lends === undefined ? options.answer : { answer: lends, rank: 1 };
  const buttons = buttonsOf(content, classId, level, undefined, answer);
  const tier = GEAR_TIERS.find(({ name }) => name === options.gear)!;
  const grid = navGridFor(content, zoneId);
  // Somewhere around the fire, another place with every seed.
  const side = 2.4 * seed;
  const at = nearestWalkable(
    grid,
    object.at.x + 2 * Math.sin(side),
    object.at.z + 2 * Math.cos(side),
    2,
  )!;
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId: 'hero',
      name: 'Zkouška',
      classId,
      zoneId,
      position: { ...at, heading: 0 },
      progress: { level, xp: 0, sp: 0 },
      inventory: {
        revision: 1,
        currency: 0,
        items: [
          ...(options.wear ?? tierSet(content, tier, classId as 'class.warden')).map((item) => ({
            slot: `equip:${item.slot!}`,
            instanceId: `worn-${item.slot!}`,
            itemId: item.id,
            qty: 1,
          })),
          {
            slot: 'bag:0',
            instanceId: 'draught',
            itemId: options.draught ?? DRAUGHT,
            qty: Math.max(1, draughts),
          },
        ],
      },
    },
  });
  sim.step();
  const player = findPlayerEntity(world, 'hero')!;
  // He walked here from the portal.
  world.remove(player, HazardShelter);
  if (options.answer) {
    const lent: BranchLendPayload = { entity: player, ...options.answer };
    sim.enqueue({ type: BRANCHES_COMMANDS.lend, actor: null, payload: lent });
    sim.step();
  }
  const payload = { id: encounter.id, ...(encounter.asleep ? { staff: true as const } : {}) };
  sim.enqueue({ type: ENCOUNTERS_COMMANDS.start, actor: player, payload });
  const [started] = sim.step().commands;
  if (!started?.result.ok) throw new Error(`no fight: ${JSON.stringify(started?.result)}`);
  const { mob: target } = encounterStateOf(sim, player)!;
  options.watch?.(sim, player, target);
  // What `nextButton` wants to know of an enemy: that something of it can be broken.
  const mob = { ...content.mobs[encounter.mob]!, skills: encounterSkillsOf(encounter) };
  const breaker = buttons
    .map(({ skill }) => content.skills[skill]!)
    .find(({ effects }) => effects.some(({ kind }) => kind === 'interrupt'));
  // Nobody below level 10 has one, and not every fight has something to break: then he keeps no mana for it.
  const breaksCost = breaker?.mp_cost ?? 0;
  const stoke = mob.skills.find((id) => content.skills[id]!.interruptible);

  const fight: GuardianFight = {
    ...{ result: 'time', seconds: 0, phase: 1, hpLeft: 0, guardianLeft: 1, drunk: 0, mpLeft: 0 },
    ...{ marks: 0, marked: 0, stokes: 0, broken: 0, uses: 0 },
    taken: { marks: 0, blows: 0, embers: 0 },
  };
  let isOver = false;
  sim.bus.on('encounters.ended', ({ result, phase, ms }) => {
    isOver = true;
    const own = world.require(player, Health);
    const his = world.require(target, Health);
    const mana = world.require(player, Mana);
    Object.assign(fight, {
      ...{ result, phase, seconds: ms / 1000 },
      ...{ hpLeft: own.hp / own.maxHp, guardianLeft: his.hp / his.maxHp },
      mpLeft: mana.mp / mana.maxMp,
    });
  });
  sim.bus.on('marks.ended', ({ source, result, hit }) => {
    if (source !== target || result !== 'landed') return;
    fight.marks += 1;
    if (hit.includes(player)) fight.marked += 1;
  });
  sim.bus.on('skills.used', ({ entity, skillId }) => {
    if (entity === player && skillId === options.countsUses) fight.uses += 1;
  });
  sim.bus.on('skills.hit', ({ dst, dmg }) => {
    if (dst === player) fight.taken.marks += dmg;
  });
  sim.bus.on('combat.attack_resolved', ({ dst, dmg }) => {
    if (dst === player) fight.taken.blows += dmg;
  });
  sim.bus.on('hazards.burned', ({ amount }) => {
    fight.taken.embers += amount;
  });
  // Whether he sees a gold cast in time, by a stream of his own.
  const rng = createRng(seed ^ 0x676f_6c64);
  let readsCast = true;
  sim.bus.on('skills.cast_started', ({ entity, skillId }) => {
    if (entity !== target || skillId !== stoke) return;
    fight.stokes += 1;
    readsCast = rng.next() < dodge + 0.05;
  });
  sim.bus.on('skills.cast_ended', ({ entity, reason }) => {
    if (entity === target && reason === 'interrupted') fight.broken += 1;
  });

  const positionOf = (entity: EntityId): Point2 => world.require(entity, Position);
  const isWithin = (margin: number) => (p: Point2) =>
    Math.hypot(p.x - arena.center.x, p.z - arena.center.z) <= arena.radius - margin;
  // Up to the very edge: with less room a stone beside it would leave him no way that is there.
  const dodger = new Dodger(sim, player, dodge, seed, isWithin(0.05), options.hopsAfterMs);
  const walk = (to: Point2) =>
    sim.enqueue({
      type: MOVEMENT_COMMANDS.moveTo,
      actor: player,
      payload: { x: to.x, z: to.z, seq: 1 },
    });
  const burns = (at: Point2): boolean => burningPatches(world, player)(at);
  const isMarked = ({ x, z }: Point2): boolean =>
    hostileMarks(world).some(({ hits }) => hits(x, z));
  const crosses = (from: Point2, to: Point2, what: (at: Point2) => boolean): boolean =>
    [0.2, 0.4, 0.6, 0.8, 1].some((share) =>
      what({ x: from.x + (to.x - from.x) * share, z: from.z + (to.z - from.z) * share }),
    );
  /** Free ground nobody will strike or burn, straight ahead from here and not through a mark. */
  const isGood = (to: Point2): boolean =>
    isWithin(EDGE_M)(to) &&
    isWalkable(grid, to.x, to.z) &&
    hasLineOfSight(grid, positionOf(player), to) &&
    !crosses(positionOf(player), to, isMarked) &&
    !burns(to);
  /** The good place among those around him that is best by `score`. */
  const best = (radii: readonly number[], score: (to: Point2) => number): Point2 | null => {
    const from = positionOf(player);
    const places = radii.flatMap((m) =>
      Array.from({ length: 24 }, (_, i) => ({
        x: from.x + m * Math.sin((i * Math.PI) / 12),
        z: from.z + m * Math.cos((i * Math.PI) / 12),
      })),
    );
    const good = places.filter(isGood);
    return good.reduce<Point2 | null>((a, b) => (a && score(a) >= score(b) ? a : b), null);
  };
  const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.z - b.z);
  const invariants = [...createEncounterInvariants(sim.content), ...createSkillInvariants(content)];
  const step = (): void => {
    const report = sim.step();
    for (const invariant of invariants) {
      const problem = invariant.check(sim, report);
      if (problem !== null) throw new Error(`${invariant.id} at ${report.nowMs} ms: ${problem}`);
    }
  };

  let left = draughts;
  let drinkAgainMs = 0;
  let burntAtMs: number | null = null;
  let isStriking = false;
  let walksUntilMs = 0;
  let looksAgainMs = 0;
  while (!isOver) {
    const { hp, maxHp } = world.require(player, Health);
    const now = clock.nowMs;
    if (left > 0 && now >= drinkAgainMs && hp / maxHp < hand.drinkBelow) {
      left -= 1;
      fight.drunk += 1;
      drinkAgainMs = now + 1000 * content.balance.inventory.use_cooldown_s + 200;
      sim.enqueue({
        type: INVENTORY_COMMANDS.use,
        actor: player,
        payload: { instanceId: 'draught' },
      });
    }
    const isBegun = encounterStateOf(sim, player)?.preludeMs === undefined;
    burntAtMs = burningOn(world, player) === null ? null : (burntAtMs ?? now);
    const moved = (hand: Hand | undefined): boolean => {
      const answer = isBegun && hand?.({ sim, player, guardian: target });
      if (answer === 'walks') isStriking = false;
      return Boolean(answer);
    };
    if (
      !isBegun ||
      moved(options.hands?.first) ||
      holdsMark(sim, player, buttons, dodger) ||
      dodger.act() ||
      moved(options.hands?.then)
    ) {
      step();
      continue;
    }
    if (now < walksUntilMs && isMoving(world, player)) {
      step();
      continue;
    }
    const [own, his] = [positionOf(player), positionOf(target)];
    // Off the embers, as soon as he has felt them.
    if (burntAtMs !== null && now - burntAtMs >= ANSWER_MS && !castingOf(world, player)) {
      const to = best([2, 3, 4, 5], (p) =>
        isMage ? -distance(p, own) : -Math.abs(distance(p, his) - hand.distance),
      );
      if (to) {
        walk(to);
        [walksUntilMs, isStriking, burntAtMs] = [now + 1500, false, null];
        step();
        continue;
      }
    }
    const isNear =
      isMage && distance(own, his) < TOO_NEAR_M && now >= looksAgainMs && !dodger.staysPut();
    if (isNear && !castingOf(world, player) && rng.next() >= dodge) {
      looksAgainMs = now + LOOKS_AGAIN_MS;
    } else if (isNear && !castingOf(world, player)) {
      const to = best([RETREAT_M, RETREAT_M * 0.7], (p) => distance(p, his));
      if (to && distance(to, his) > distance(own, his) + 2) {
        walk(to);
        [walksUntilMs, isStriking] = [now + 2500, false];
        step();
        continue;
      }
    }
    // A blink out of the arena would end the fight.
    const blinkM = 8.5;
    const away = distance(own, his) || 1;
    const landing = {
      x: own.x + ((own.x - his.x) / away) * blinkM,
      z: own.z + ((own.z - his.z) / away) * blinkM,
    };
    const hasMissedIt = castingOf(world, target)?.skillId === stoke && !readsCast;
    // The way to him leads over embers or into a mark: he comes by himself.
    const isFenced = crosses(own, his, (spot) => burns(spot) || isMarked(spot));
    const waits = away > REACH_M[isMage ? 'far' : 'near'] && isFenced;
    // The attack would lead him over the embers.
    if (waits && isStriking) {
      isStriking = false;
      sim.enqueue({ type: MOVEMENT_COMMANDS.stop, actor: player, payload: {} });
    }
    const { mp } = world.require(player, Mana);
    const allowed = buttons.filter(({ skill, on }) => {
      const { effects, mp_cost } = content.skills[skill]!;
      const runs = effects.some(({ kind }) => kind === 'dash');
      if (isFenced && on === 'mob' && (runs || away > content.skills[skill]!.range_m)) return false;
      if (runs && dodger.staysPut()) return false;
      if (skill !== breaker?.id && mp - mp_cost < BREAKS_KEPT * breaksCost) return false;
      if (effects.some(({ kind }) => kind === 'blink'))
        return isWithin(0)(landing) && !dodger.staysPut();
      return !(hasMissedIt && effects.some(({ kind }) => kind === 'interrupt'));
    });
    const button = nextButton({
      ...{ sim, player, target, mob, buttons: allowed },
      foes: [distance(own, his)],
      reads: true,
    });
    if (button) {
      const targetId = button.on === 'self' ? player : target;
      sim.enqueue({
        type: SKILLS_COMMANDS.use,
        actor: player,
        payload: { skillId: pressedOf(button), targetId },
      });
    } else if (!isStriking && !waits) {
      isStriking = true;
      sim.enqueue({ type: COMBAT_COMMANDS.attack, actor: player, payload: { entityId: target } });
    }
    step();
  }
  // The tick that clears the ground.
  step();
  return fight;
}
