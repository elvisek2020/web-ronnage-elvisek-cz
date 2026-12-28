/**
 * PV1 (ADR 0103, docs/milestones/HN-PV1.md §10): many fights of one careful player against the stone stag, at every level it may be woken at, and what its rule
 * did in them: how many silences were kept, what broke the others, how long the skin was open. Bands: listener.test.ts.
 */
import type { ClassId, ContentBundle, Item } from '@ronnage/content-schema';
import { type AnswerNow, STEER_ANGLE_STEPS } from '@ronnage/shared';
import {
  createRng,
  type EncounterNoise,
  EncounterRun,
  Health,
  Inventory,
  INVENTORY_COMMANDS,
  Mana,
  MOVEMENT_COMMANDS,
  Position,
  SKILLS_COMMANDS,
} from '@ronnage/sim';
import { GEAR_TIERS, tierSet } from './economy';
import { guardianFight, type GuardianFight, type Hand } from './guardian';
import { healingFriend } from './healing-friend';
import { wearOf } from './wear';

export const LISTENER = 'encounter.listener';

/** He lets go so long before it listens (ms): what is on its way then arrives in time, and nothing new is asked for. */
const LETS_GO_MS = 200;
/** Whoever does not notice takes a step so long after it began to listen (ms), so far (m). */
const STEPS_AFTER_MS = 600;
const STEP_M = 1.5;

/**
 * Hands for the silence. `share` = how many of them he keeps, by a stream of his own; every other one he breaks for certain, or whoever just stands there and
 * strikes would be quiet without knowing it.
 */
export function quietHand(content: ContentBundle, share: number, seed: number): Hand {
  const { x: middle } = content.encounters![LISTENER]!.arena.center;
  const rng = createRng(seed ^ 0x6875_7368);
  let known: number | null = null;
  let [keeps, hasStepped] = [false, false];
  return ({ sim, player, guardian }) => {
    const { world, clock } = sim;
    const silence = world.get(guardian, EncounterRun)?.silence;
    if (!silence) return false;
    const { listensMs } = silence;
    if (known !== listensMs) [known, keeps, hasStepped] = [listensMs, rng.next() < share, false];
    if (keeps) return clock.nowMs >= listensMs - LETS_GO_MS && 'rests';
    if (hasStepped || clock.nowMs < listensMs + STEPS_AFTER_MS) return false;
    hasStepped = true;
    const { x, z } = world.require(player, Position);
    const payload = { x: x + (x > middle ? -STEP_M : STEP_M), z, seq: 1 };
    sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: player, payload });
    return 'walks';
  };
}

/** Ticks of the server (ms): what comes in between them counts with the next one. */
const TICK_MS = 100;
/** Whoever taps the ground again and again does it every so many ticks. */
const TAPS_EVERY = 2;

export interface LateHand {
  noise: EncounterNoise;
  /** From the server to him and back (ms). */
  roundTripMs: number;
  /** So long after it began to listen on his screen he still did it (ms), 0 = he let go in time. */
  lateMs?: number;
  /** What he presses. */
  skillId: string;
}

/**
 * Whoever goes on until the silence has begun on HIS screen: he holds a stick, taps the ground all the time or presses one more skill, and the server hears the
 * last of it a round trip after it began to listen. Then his hands rest.
 */
export function lateHand({ noise, roundTripMs, lateMs = 0, skillId }: LateHand): Hand {
  let seq = 1000;
  return ({ sim, player, guardian }) => {
    const { world, clock } = sim;
    const silence = world.get(guardian, EncounterRun)?.silence;
    if (!silence) return false;
    // What he does in this step counts at `now`.
    const now = clock.nowMs + TICK_MS;
    const lastMs = silence.listensMs + roundTripMs + lateMs;
    if (now > lastMs) return 'rests';
    const own = world.require(player, Position);
    const his = world.require(guardian, Position);
    // Round him, to and fro, so nobody leaves the arena.
    const side = Math.floor(now / 1000) % 2 === 0 ? 1.5 : -1.5;
    const heading = Math.atan2(his.x - own.x, his.z - own.z) + side;
    const send = (type: string, payload: object) => sim.enqueue({ type, actor: player, payload });
    if (noise === 'stick') {
      const turns = heading / (2 * Math.PI);
      const angle = Math.floor((turns - Math.floor(turns)) * STEER_ANGLE_STEPS);
      const letsGo = now === lastMs && lateMs === 0;
      send(MOVEMENT_COMMANDS.steer, { angle: letsGo ? null : angle, seq: (seq += 1) });
    } else if (noise === 'tap') {
      if (((lastMs - now) / TICK_MS) % TAPS_EVERY !== 0) return 'walks';
      const to = { x: own.x + 4 * Math.sin(heading), z: own.z + 4 * Math.cos(heading) };
      send(MOVEMENT_COMMANDS.moveTo, { ...to, seq: (seq += 1) });
    } else {
      if (now === lastMs) send(SKILLS_COMMANDS.use, { skillId, targetId: guardian });
      return 'rests';
    }
    return 'walks';
  };
}

/** What somebody of a level wears: the newest gear of the shops, from 20 on the set of the last keeper. */
export function wearAt(content: ContentBundle, classId: ClassId, level: number): Item[] {
  if (level >= 20) return wearOf(content, classId, 'keeper');
  const sold = GEAR_TIERS.filter((tier) => tier.crafted && tier.level <= level);
  return tierSet(content, sold.at(-1)!, classId);
}

/** Drinks mana below this share of it, while his health is above that one. */
const MANA_BELOW = 0.15;
const HEALTHY = 0.5;

/** Whoever has mana tonics with him, too: they share the wait and the three of the fight with what heals. */
export function manaHand(content: ContentBundle, level: number): Hand {
  const itemId = level >= 14 ? 'item.grand_mana_tonic' : 'item.strong_mana_tonic';
  const waitMs = 1000 * content.balance.inventory.use_cooldown_s + 200;
  let [isGiven, againMs] = [false, 0];
  return ({ sim, player }) => {
    const { world, clock } = sim;
    if (!isGiven) {
      isGiven = true;
      const payload = { entity: player, itemId, qty: 20, reason: 'gm_grant', sourceRef: 'mana' };
      sim.enqueue({ type: INVENTORY_COMMANDS.grant, actor: null, payload });
      return false;
    }
    const { mp, maxMp } = world.require(player, Mana);
    const { hp, maxHp } = world.require(player, Health);
    if (mp / maxMp >= MANA_BELOW || hp / maxHp <= HEALTHY || clock.nowMs < againMs) return false;
    const items = Object.values(world.require(player, Inventory).items);
    const tonic = items.find((item) => item.itemId === itemId);
    if (!tonic) return false;
    againMs = clock.nowMs + waitMs;
    const payload = { instanceId: tonic.instanceId };
    sim.enqueue({ type: INVENTORY_COMMANDS.use, actor: player, payload });
    return false;
  };
}

/** The best healing draught he may drink. */
export const draughtAt = (level: number): string =>
  level >= 14 ? 'item.grand_healing_draught' : 'item.strong_healing_draught';

export interface ListenerOptions {
  classId: ClassId;
  level: number;
  /** Share of the marks he leaves, share of the silences he keeps. */
  leaves: number;
  keeps: number;
  /** In his bag; how many of them go down says the content. */
  draughts?: number;
  /** He drinks mana as well when he runs dry. */
  mana?: boolean;
  /** Somebody beside him who only heals him (`healing-friend.ts`). */
  friend?: boolean;
  /** Another gear than `wearAt`. */
  wear?: readonly Item[];
  /** R3: what he has answered at the old lamp. */
  answer?: AnswerNow;
  /** Instead of `keeps`: what else he does in a silence. */
  hand?: Hand;
}

export interface ListenerFight extends GuardianFight {
  /** Draughts that went down, whatever he tried. */
  swallowed: number;
  silences: number;
  /** What was loud in each silence he broke. */
  noises: EncounterNoise[];
  /** Share of the fight in which the skin was cracked; how often a mark closed it. */
  open: number;
  shut: number;
  /** The least mana he had, 0 to 1. */
  leastMana: number;
  /** What a friend did for him: how often he tried, how often it reached him. */
  helped: { tried: number; reached: number };
}

export function listenerFights(
  content: ContentBundle,
  options: ListenerOptions,
  seeds: readonly number[],
): ListenerFight[] {
  const { leaves, keeps, draughts = 3, wear, hand, classId, level, answer, mana, friend } = options;
  const worn = wear ?? wearAt(content, classId, level);
  return seeds.map((seed) => {
    const seen = { swallowed: 0, silences: 0, shut: 0, leastMana: 1 };
    const noises: EncounterNoise[] = [];
    let [openSteps, steps] = [0, 0];
    const drinks = mana ? manaHand(content, level) : undefined;
    const helper = friend ? healingFriend(content, level) : undefined;
    // Asked in every step once he has got up: it looks, and drinks mana.
    const look: Hand = (view) => {
      const { sim, player, guardian } = view;
      const { world, clock } = sim;
      const { drunk, openUntilMs } = world.require(guardian, EncounterRun);
      const { mp, maxMp } = world.require(player, Mana);
      steps += 1;
      openSteps += Number(clock.nowMs < openUntilMs);
      seen.swallowed = drunk;
      seen.leastMana = Math.min(seen.leastMana, mp / maxMp);
      helper?.hand(view);
      return drinks?.(view) ?? false;
    };
    const fight = guardianFight({
      ...{ content, encounterId: LISTENER, classId, level, seed, gear: 'guild', wear: worn },
      ...{ draughts, draught: draughtAt(level), dodge: leaves, ...(answer && { answer }) },
      hands: { first: look, then: hand ?? quietHand(content, keeps, seed) },
      watch: ({ bus, world }, _player, guardian) =>
        bus.on('encounters.told', ({ news }) => {
          if (news === 'fades') seen.silences += 1;
          if (news === 'shut') seen.shut += 1;
          const loud = world.require(guardian, EncounterRun).silence?.loud;
          if (news === 'loud' && loud) noises.push(loud);
        }),
    });
    const helped = { tried: helper?.tried ?? 0, reached: helper?.helped ?? 0 };
    return { ...fight, ...seen, noises, helped, open: openSteps / Math.max(1, steps) };
  });
}

const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);

/** What a table of fights says. */
export function listenerNumbers(all: readonly ListenerFight[]) {
  const of = (value: (fight: ListenerFight) => number) => mean(all.map(value));
  return {
    fights: all.length,
    won: of(({ result }) => Number(result === 'won')),
    seconds: of(({ seconds }) => seconds),
    drunk: of(({ swallowed }) => swallowed),
    marks: of(({ marks }) => marks),
    marked: of(({ marked }) => marked),
    silences: of(({ silences }) => silences),
    loud: of(({ noises }) => noises.length),
    open: of(({ open }) => open),
    shut: of(({ shut }) => shut),
    left: of(({ guardianLeft }) => guardianLeft),
  };
}
export type ListenerNumbers = ReturnType<typeof listenerNumbers>;

const percent = (share: number) => `${Math.round(100 * share)} %`;

/** One line for whoever has to change a number. */
export const listenerLine = (n: ListenerNumbers): string =>
  [
    `won ${percent(n.won)} of ${n.fights}, ${n.seconds.toFixed(0)} s, ${n.drunk.toFixed(1)} draughts`,
    `${n.marked.toFixed(1)} of ${n.marks.toFixed(1)} marks, loud in ${n.loud.toFixed(1)} of ${n.silences.toFixed(1)} silences`,
    `cracked ${percent(n.open)}, closed ${n.shut.toFixed(1)}, left ${percent(n.left)}`,
  ].join(' | ');
