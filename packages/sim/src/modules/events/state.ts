import type { ChainStep, Contribution, EventChain, Invasion } from '@ronnage/content-schema';
import type { EventRewardWho } from '@ronnage/shared';
import type { EntityId, Rng, SimContext, World } from '../../core';
import type {
  ChainState,
  ChainStepCause,
  EventOutcome,
  EventPhase,
  EventRewardPlan,
  XpBoostSource,
} from './types';

/** What can run beside each other, one of each (R2.3): a raid on a town and a step of a chain. */
export const RUN_SLOTS = ['invasion', 'chain'] as const;
export type RunSlot = (typeof RUN_SLOTS)[number];

type Point = { readonly x: number; readonly z: number };

/** One mob of a wave that is not spawned yet (`max_alive` or no walkable cell near). */
export interface QueuedMob {
  templateId: string;
  /** 1-based wave number. */
  wave: number;
  /** Circle it appears in. */
  spawn: { readonly center: Point; readonly radius: number };
  /** Where it marches to, null = it stays around its place. */
  march: Point | null;
  /** R2.3: the one a step of the kind `hunt` is about. */
  isTarget?: true;
}

/** What every run needs of its content; an invasion has it as it stands. */
export type RunPlan = Pick<
  Invasion,
  | 'name_key'
  | 'zone'
  | 'announce_s'
  | 'duration_s'
  | 'wave_gap_s'
  | 'wave_interval_s'
  | 'result_s'
  | 'max_alive'
  | 'reward'
> & {
  contribution: Contribution & { object_points?: number };
  /** R2.3: characters below it earn nothing (absent = everybody may take part). */
  min_level?: number;
};

/** R2.3: what a run of the slot `chain` knows besides (chain-run.ts). */
export interface StepRun {
  readonly id: string;
  readonly step: ChainStep;
  readonly cause: ChainStepCause;
  /** `douse`: points that are out. */
  out: Set<number>;
  reliefSent: boolean;
  /** `hunt`: the living target. */
  target: EntityId | null;
  targetFell: boolean;
  /** `defend`: creatures at the target, and since when there are enough of them. */
  atTarget: number;
  breachSinceMs: number | null;
  /** P5 (`until`): the tide whose moment ends the step, null = the sea has nothing to do with it. */
  readonly seaTide: number | null;
  /** The answer `events.chain_saved` the ended step waits for. */
  save: { id: number; giveUpAtMs: number } | null;
  /** The rewards are planned (only then the next step may come). */
  settled: boolean;
  /** Ended by the staff while the result was shown: no next step. */
  isLast: boolean;
}

/** One run (docs/milestones/M5.1.md §6.1); contribution, rewards and creatures are the same code for every slot. */
export interface Run {
  slot: RunSlot;
  runId: number;
  eventId: string;
  plan: RunPlan;
  /** Number of waves. */
  waves: number;
  /** The mobs of a wave (0-based), asked for when it starts. */
  mobsOf: (ctx: SimContext, wave: number) => QueuedMob[];
  /** Set exactly in the slot `chain`. */
  step: StepRun | null;
  /** P5: the last wave comes again and again until the run is ended by something else. */
  repeats: boolean;
  /** Never `ended` (an ended run is dropped: its slot is null). */
  phase: Exclude<EventPhase, 'ended'>;
  /** announced → first wave, running → time limit, success/failure → end of the result display. */
  deadlineMs: number;
  /** `clock.nowMs` of the first wave (0 while announced). */
  startedRunningMs: number;
  /** 0-based index of the wave that spawned last, -1 before the first wave. */
  waveIndex: number;
  waveSpawnedAtMs: number;
  /** When the last spawned wave was fully defeated (null while any of its mobs lives). */
  waveClearedAtMs: number | null;
  /** Mobs of the current wave still waiting to spawn, in wave order. */
  queue: QueuedMob[];
  /** Living event mobs of this run. */
  alive: Set<EntityId>;
  /** 1-based wave of every living event mob (removals: the component is gone by then). */
  waveOf: Map<EntityId, number>;
  /** Mobs per started wave not defeated yet (queued + alive), index = wave - 1. */
  waveRemaining: number[];
  /** Waves whose mobs are all dead. */
  wavesCleared: number;
  /** Raw contribution points by characterId (damage, heal_weight × healing, M4.16: first hits, support). */
  points: Map<string, number>;
  /**
   * M4.16: level and class of every character with points, as of its last points: the reward of
   * somebody who is away when the run succeeds.
   */
  who: Map<string, EventRewardWho>;
  /** M4.16: `<mob>:<characterId>` that got `first_hit_points`. */
  firstHits: Set<string>;
  /** M4.16: `<wave>:<helper>:<patient>` that got `support_points`. */
  support: Set<string>;
  /**
   * HP each character lost to event mobs of this run and has not had healed back yet: heals earn
   * points only up to this (healing HP lost to ordinary mobs is no contribution, M5.1 §6.1.3).
   * Cleared when the character dies.
   */
  eventDamage: Map<string, number>;
  /** Last known HP of every alive event mob (effective damage: the killing blow without overkill). */
  lastHp: Map<EntityId, number>;
  outcome: EventOutcome | null;
  /** Set while the run removes its own mobs (stop, failure): removals do not count as defeats. */
  closing: boolean;
  /** Own stream of the wave spawn points (`eventStreamSeed(ctx, 'event_spawn', runId, SPAWN_SALT)`). */
  rng: Rng;
}

/** A planned reward on its way to the character (queued, in flight or held). */
export interface Delivery {
  plan: EventRewardPlan;
  /** `clock.nowMs` of the plan. */
  plannedAtMs: number;
  /** `reward.hold_s` of the run. */
  holdMs: number;
  /** Inventory transaction attempts that failed with a retryable reason. */
  attempts: number;
  /** The rolled item did not fit into the bag; only currency (and XP) are delivered. */
  itemsForfeited: boolean;
  /**
   * Set after a retryable failure (`conflict`, `db_error`, `not_found`): the inventory view the
   * failed attempt was planned against. The retry waits until the step after the failure, no
   * pending mutation of the character, and a changed view (another entity after a rejoin, another
   * revision after a reload) or the fallback wait (`REWARD_CONFLICT_WAIT_MS` after a `conflict`,
   * else `REWARD_RETRY_WAIT_MS`; M5.1 §6.1.6 step 7). Null otherwise.
   */
  retry: RetryGate | null;
}

/** The view a failed reward transaction was planned against (`Delivery.retry`). */
export interface RetryGate {
  entity: EntityId;
  /** `expectedRevision` of the failed mutation. */
  revision: number;
  /** `clock.nowMs` of the step that reported the failure. */
  failedAtMs: number;
  /** The failure was a `conflict`: wait for the server's reload (`REWARD_CONFLICT_WAIT_MS`). */
  conflict: boolean;
}

/** A reward of a character that is not present; delivered on its next join before `expiresAtMs`. */
export interface HeldReward {
  delivery: Delivery;
  expiresAtMs: number;
}

/** Module-private state of one simulation (never shared between worlds). */
export interface EventsState {
  /** Next run id (per simulation, from 1). */
  nextRunId: number;
  /** At most one run per slot. */
  runs: Record<RunSlot, Run | null>;
  xpBoost: { factor: number; source: XpBoostSource | null };
  /** Rewards of present characters waiting for their turn (FIFO). */
  deliveries: Delivery[];
  /** Rewards of absent characters by `rewardKey` (insertion order = plan order). */
  held: Map<string, HeldReward>;
  /** mutationId → delivery waiting for `inventory.commit`. */
  inFlight: Map<number, Delivery>;
  /** `rewardKey`s already delivered (never twice). */
  delivered: Set<string>;
  /**
   * Rewards whose inventory part finished while the character had no entity (a commit landing
   * after the despawn): the XP/SP waits for the next join until `expiresAtMs` (`reward.hold_s`),
   * then `events.reward_delivered` reports it forfeited. Keyed by `rewardKey`.
   */
  awaitingXp: Map<string, AwaitingXp>;
  /** R2.3: the chains of the content by id, null until they are first asked for (`chainsOf`). */
  chains: Map<string, Chain> | null;
  /** R2.3 `events.chain_hold`. */
  chainsHeld: boolean;
  nextSaveId: number;
  nextScanAtMs: number;
}

/** R2.3: a chain of the content and where it is (chains.ts). */
export interface Chain {
  readonly content: EventChain;
  state: ChainState;
  /** Who is in its area and since when, by characterId (only while nothing runs). */
  present: Map<string, number>;
  /** The step of `state` begins again as soon as somebody is there; until then, or the chain rests. */
  resumeUntilMs: number | null;
  /** Who shortened the pause, and on which contract day: once a day each. */
  hastened: Map<string, string>;
  /** Who asked for it while it ran and has had no reward since: the next pause is short. */
  waiting: Set<string>;
  /** Set while the aftermath of `state` is really there. */
  aftermath: { id: string; patrol: Set<EntityId>; heldSlots: ReadonlySet<number> } | null;
}

/** The finished inventory part of a reward whose XP/SP waits for the character (§6.1.6). */
export interface AwaitingXp {
  delivery: Delivery;
  outcome: { currency: number; items: Array<{ itemId: string; qty: number }> };
  inventoryFailed: boolean;
  expiresAtMs: number;
}

const states = new WeakMap<World, EventsState>();

/** The world's events state, created on first use. */
export function eventsStateOf(world: World): EventsState {
  let state = states.get(world);
  if (!state) {
    state = {
      nextRunId: 1,
      runs: { invasion: null, chain: null },
      xpBoost: { factor: 1, source: null },
      deliveries: [],
      held: new Map(),
      inFlight: new Map(),
      delivered: new Set(),
      awaitingXp: new Map(),
      chains: null,
      chainsHeld: false,
      nextSaveId: 1,
      nextScanAtMs: 0,
    };
    states.set(world, state);
  }
  return state;
}

/** The runs of a world in the order of the slots. */
export function runsOf(world: World): Run[] {
  const { runs } = eventsStateOf(world);
  return RUN_SLOTS.flatMap((slot) => runs[slot] ?? []);
}

/** `${runId}:${characterId}`: one reward per character and run. */
export function rewardKey(plan: Pick<EventRewardPlan, 'runId' | 'characterId'>): string {
  return `${plan.runId}:${plan.characterId}`;
}

/** Floored contribution points (views, eligibility, plan). */
export function flooredPoints(points: number): number {
  return Number.isFinite(points) ? Math.max(0, Math.floor(points)) : 0;
}

/** Sum of the floored points of every character of the run. */
export function totalPoints(run: Run): number {
  let total = 0;
  for (const points of run.points.values()) total += flooredPoints(points);
  return total;
}

/** Points a character needs for a reward: max(1, total × min_share), at most `threshold_cap` (M4.16). */
export function eligibilityThreshold(run: Run, total: number): number {
  const { min_share: share, threshold_cap: cap = Number.POSITIVE_INFINITY } = run.plan.reward;
  return Math.min(cap, Math.max(1, total * share));
}
