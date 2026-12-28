/**
 * HN (ADR 0103, docs/milestones/HN-PV1.md §9): many fights of one careful player against „Nikdo“, at every level that may call him, and what his rule did in
 * them: how often the chandelier was pulled, how often it hit, how long the tin was open. The hands lead him under it and pull with a given skill; marks
 * they leave like in every other fight (`Dodger`). Bands: nobody.test.ts.
 */
import type { ClassId, ContentBundle, EncounterDrops, Item } from '@ronnage/content-schema';
import type { AnswerNow } from '@ronnage/shared';
import {
  autoAttackTargetOf,
  COMBAT_COMMANDS,
  createRng,
  EncounterRun,
  type EntityId,
  GroundMark,
  isMoving,
  isUsingQuestObject,
  MOVEMENT_COMMANDS,
  type Point2,
  Position,
  QUESTS_COMMANDS,
  type SimEncounterNews,
  type Simulation,
} from '@ronnage/sim';
import { ANSWER_MS, Dodger, hostileMarks } from './dodge';
import { boughtSet } from './economy';
import { guardianFight, type GuardianFight, type Hand } from './guardian';
import { healingFriend } from './healing-friend';
import { manaHand } from './listener';

export const NOBODY = 'encounter.nobody';
export const NOBODY_HALBERDS = 'skill.nobody_halberds';

/** So long before the tin shuts he looks for the next rope (ms). */
const LOOKS_BEFORE_MS = 1500;
/** No way to a rope any more when the halberds come this soon (ms). */
const KEEPS_CLEAR_MS = 3500;
/** Whoever has not thought of the ropes thinks of them again after this long (ms). */
const FORGETS_MS = 9000;
/** With the creature this near he first runs under the lamp and a step past it, so that it follows through it (m). */
const LEADS_WITHIN_M = 9;
const PAST_THE_MIDDLE_M = 1.4;
/** He goes on to the rope once it is this near (m). */
const FOLLOWS_WITHIN_M = 4.5;
/** At the rope he waits so long (ms) for a creature that stands beside the ring this near to him (m), then he leads it once more. */
const WAITS_MS = 2500;
const STANDS_BESIDE_M = 3.5;
/** How much closer to the middle than the ring says he wants to see it (m). */
const SURE_M = 0.2;
/** Whoever does not look at the ring pulls as soon as it is this near to him (m). */
const BLIND_M = 3.2;
/** He looks along his way for marks this often (m). */
const LOOKS_EVERY_M = 0.5;

const dropsOf = (content: ContentBundle): EncounterDrops => content.encounters![NOBODY]!.drops!;

interface RopeHands {
  /** Share of his chances he takes, by a stream of his own. */
  pulls: number;
  /** How far his plain blows reach (m). */
  strikesM: number;
  /** The clumsy hand: straight to the rope, and a pull when the creature is near, without a look at the ring. */
  isBlind: boolean;
  /** Would he not walk from here to there, because of a mark he has understood? */
  shuns: (from: Point2, to: Point2) => boolean;
}

/**
 * What he knows of the marks: the same decisions as those of the hands that leave them (`Dodger`, the same stream), or he would run back into one he has just
 * left. `look` before every step.
 */
function readerOf(sim: Simulation, player: EntityId, leaves: number, seed: number) {
  const dodger = new Dodger(sim, player, leaves, seed);
  const understood = () =>
    hostileMarks(sim.world).filter(
      ({ id, fromMs }) => dodger.leaves(id) && sim.clock.nowMs - fromMs >= ANSWER_MS,
    );
  return {
    look: (): void => hostileMarks(sim.world).forEach(({ id }) => dodger.leaves(id)),
    shuns: (from: Point2, to: Point2): boolean =>
      understood().some(({ hits }) => {
        if (hits(to.x, to.z)) return true;
        // Out of one he stands in every way is good.
        if (hits(from.x, from.z)) return false;
        const steps = Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / LOOKS_EVERY_M);
        return Array.from({ length: steps }, (_, i) => i / steps).some((share) =>
          hits(from.x + (to.x - from.x) * share, from.z + (to.z - from.z) * share),
        );
      }),
  };
}

/** Hands for the ropes: under the lamp, a step past it, to the rope, and a pull once it stands in the ring. */
export function ropeHand(
  content: ContentBundle,
  seed: number,
  { pulls, strikesM, isBlind, shuns }: RopeHands,
): Hand {
  const { places, r } = dropsOf(content);
  const rng = createRng(seed ^ 0x726f_7065);
  let goal: number | null = null;
  let isLeading = false;
  let atRopeMs = 0;
  let thinksAgainMs = 0;
  return ({ sim, player, guardian }) => {
    const { world, clock } = sim;
    const now = clock.nowMs;
    const run = world.get(guardian, EncounterRun);
    if (!run || run.result !== null) return false;
    // It hangs in his hands: nothing else until it is down.
    if (isUsingQuestObject(world, player)) return 'rests';
    const [own, his] = [world.require(player, Position), world.require(guardian, Position)];
    const from = (to: Point2) => Math.hypot(own.x - to.x, own.z - to.z);
    const nearM = from(his);
    const areWallsOut = world.query(GroundMark).some((id) => world.require(id, GroundMark).loose);
    const wants =
      now > run.openUntilMs - LOOKS_BEFORE_MS &&
      now >= run.slipsUntilMs &&
      !areWallsOut &&
      run.specialAtMs - now > KEEPS_CLEAR_MS;
    if (goal !== null && (!wants || run.drops[goal]!.readyAtMs > now)) goal = null;
    if (goal === null && wants && now >= thinksAgainMs) {
      const [nearest] = places
        .map(({ rope }, i) => ({ i, m: from(rope) }))
        .filter(({ i }) => run.drops[i]!.readyAtMs <= now)
        .sort((a, b) => a.m - b.m);
      if (nearest && rng.next() < pulls) {
        goal = nearest.i;
        isLeading = !isBlind && nearM < LEADS_WITHIN_M;
        atRopeMs = now;
      } else if (nearest) thinksAgainMs = now + FORGETS_MS;
    }
    if (goal === null) return false;

    const { at, id, rope } = places[goal]!;
    /** He holds his place and strikes from there; a step towards it or away from it would undo the way here. */
    const holds = (): 'rests' => {
      if (nearM <= strikesM && autoAttackTargetOf(world, player) !== guardian) {
        const payload = { entityId: guardian };
        sim.enqueue({ type: COMBAT_COMMANDS.attack, actor: player, payload });
      }
      return 'rests';
    };
    const walk = (to: Point2): 'walks' | 'rests' => {
      if (shuns(own, to)) {
        if (!isMoving(world, player)) return holds();
        sim.enqueue({ type: MOVEMENT_COMMANDS.stop, actor: player, payload: {} });
        return 'walks';
      }
      if (isMoving(world, player)) return 'walks';
      sim.enqueue({
        type: MOVEMENT_COMMANDS.moveTo,
        actor: player,
        payload: { x: to.x, z: to.z, seq: 1 },
      });
      return 'walks';
    };
    if (isLeading) {
      const past = { x: at.x, z: at.z + PAST_THE_MIDDLE_M * Math.sign(at.z - rope.z) };
      if (from(past) > 0.8) return walk(past);
      if (nearM > FOLLOWS_WITHIN_M) return 'walks';
      isLeading = false;
    }
    if (from(rope) > 0.6) {
      atRopeMs = now;
      return walk(rope);
    }
    const isUnder = isBlind
      ? nearM < BLIND_M
      : Math.hypot(his.x - at.x, his.z - at.z) <= r - SURE_M;
    if (isUnder) {
      if (!isMoving(world, player)) {
        sim.enqueue({ type: QUESTS_COMMANDS.use, actor: player, payload: { objectId: id } });
      }
      return 'rests';
    }
    if (!isBlind && now - atRopeMs > WAITS_MS && nearM < STANDS_BESIDE_M) isLeading = true;
    return holds();
  };
}

export interface NobodyOptions {
  classId: ClassId;
  level: number;
  /** Share of the marks he leaves, share of the chances with a rope he takes. */
  leaves: number;
  pulls: number;
  /** The clumsy hand: he never looks at the ring. */
  isBlind?: boolean;
  /** In his bag; how many of them go down says the content. */
  draughts?: number;
  /** He drinks mana as well when he runs dry (`manaHand`); they share the three of the fight with what heals. */
  mana?: boolean;
  /** Somebody beside him who only heals him (`healing-friend.ts`). */
  friend?: boolean;
  /** Another gear than the best of the shops. */
  wear?: readonly Item[];
  /** R3: a lent answer, absent = the class as it is. */
  answer?: AnswerNow;
}

export interface NobodyFight extends GuardianFight {
  told: Partial<Record<SimEncounterNews, number>>;
  /** Share of the fight in which the tin was open. */
  open: number;
  /** „Zbraň ven!“: how often it came, how often it hit him. */
  halberds: number;
  speared: number;
  /** What a friend did for him: how often he tried, how often it reached him. */
  helped: { tried: number; reached: number };
}

export function nobodyFights(
  content: ContentBundle,
  { leaves, pulls, isBlind = false, draughts = 3, mana, friend, wear, ...who }: NobodyOptions,
  seeds: readonly number[],
): NobodyFight[] {
  const strikesM = content.classes[who.classId]!.combat.attack_range;
  const worn = wear ?? boughtSet(content, who.classId, who.level);
  return seeds.map((seed) => {
    const told: NobodyFight['told'] = {};
    let [openSteps, steps, halberds, speared] = [0, 0, 0, 0];
    let reader: ReturnType<typeof readerOf> | undefined;
    const drinks = mana ? manaHand(content, who.level) : undefined;
    const helper = friend ? healingFriend(content, who.level) : undefined;
    // Asked in every step once it has got up: he looks, and the table counts.
    const look: Hand = (view) => {
      const { sim, player, guardian } = view;
      const { world, clock } = sim;
      reader ??= readerOf(sim, player, leaves, seed);
      reader.look();
      steps += 1;
      openSteps += Number(clock.nowMs < (world.get(guardian, EncounterRun)?.openUntilMs ?? 0));
      helper?.hand(view);
      return drinks?.(view) ?? false;
    };
    const shuns = (from: Point2, to: Point2) => reader?.shuns(from, to) ?? false;
    const watch = (sim: Simulation, player: EntityId): void => {
      sim.bus.on('encounters.told', ({ news }) => {
        told[news] = (told[news] ?? 0) + 1;
      });
      let landedMs = -1;
      sim.bus.on('marks.ended', ({ skillId, result, hit }) => {
        if (skillId !== NOBODY_HALBERDS || result !== 'landed') return;
        // Both walls strike in one moment.
        if (landedMs !== sim.clock.nowMs) halberds += 1;
        landedMs = sim.clock.nowMs;
        if (hit.includes(player)) speared += 1;
      });
    };
    const fight = guardianFight({
      ...{ content, encounterId: NOBODY, seed, gear: 'beacon', wear: worn, draughts },
      ...{ ...who, dodge: leaves, watch },
      hands: { first: look, then: ropeHand(content, seed, { pulls, strikesM, isBlind, shuns }) },
    });
    const helped = { tried: helper?.tried ?? 0, reached: helper?.helped ?? 0 };
    return { ...fight, told, open: openSteps / Math.max(1, steps), halberds, speared, helped };
  });
}

const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);

/** What a table of fights says. */
export function nobodyNumbers(all: readonly NobodyFight[]) {
  const of = (value: (fight: NobodyFight) => number) => mean(all.map(value));
  const told = (news: SimEncounterNews) => of((fight) => fight.told[news] ?? 0);
  return {
    fights: all.length,
    won: of(({ result }) => Number(result === 'won')),
    seconds: of(({ seconds }) => seconds),
    drunk: of(({ drunk }) => drunk),
    marks: of(({ marks }) => marks),
    marked: of(({ marked }) => marked),
    halberds: of(({ halberds }) => halberds),
    speared: of(({ speared }) => speared),
    pulled: told('pulled'),
    hit: told('hit'),
    slipped: told('slipped'),
    open: of(({ open }) => open),
    left: of(({ guardianLeft }) => guardianLeft),
    ends: Object.entries(Object.groupBy(all, ({ result }) => result)).map(
      ([result, those]) => `${result} ${those.length}`,
    ),
  };
}
export type NobodyNumbers = ReturnType<typeof nobodyNumbers>;

const percent = (share: number) => `${Math.round(100 * share)} %`;

/** One line of the table in docs/milestones/HN-PV1.md §9. */
export const nobodyLine = (n: NobodyNumbers): string =>
  [
    `won ${percent(n.won)} of ${n.fights}, ${n.seconds.toFixed(0)} s, ${n.drunk.toFixed(1)} draughts`,
    `${n.marked.toFixed(1)} of ${n.marks.toFixed(1)} marks, halberds ${n.speared.toFixed(1)} of ${n.halberds.toFixed(1)}`,
    `lamp ${n.hit.toFixed(1)} of ${n.pulled.toFixed(1)}, slipped ${n.slipped.toFixed(1)}, open ${percent(n.open)}`,
    `left ${percent(n.left)}, ${n.ends.join(', ')}`,
  ].join(' | ');
