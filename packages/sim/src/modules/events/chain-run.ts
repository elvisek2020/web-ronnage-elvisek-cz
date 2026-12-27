/**
 * R2.3 (docs/modules/events.md, "Řetěz"): one step of a chain as a run: which creatures come, when it is won or lost, and the
 * handshake with the database before anybody is paid. Waves, points and rewards are the code of the invasions (run.ts,
 * rewards.ts); what comes after a step is chains.ts.
 */
import { chainOfObject, type ChainStep, type EventChain } from '@ronnage/content-schema';
import { tideOfMomentSince, untilMomentOfTideMs } from '@ronnage/shared';
import type { EntityId, SimContext } from '../../core';
import { Player } from '../presence';
import { InZone, Position, seaNowIn } from '../spatial';
import { nextState, scaledTemplates } from './chain';
import { addPoints, characterOf, mayTakePart } from './contribution';
import { planRewards } from './rewards';
import {
  advanceWaves,
  beginRun,
  beginRunning,
  emitEnded,
  emitPhase,
  removeAlive,
  spawnQueued,
} from './run';
import { eventsStateOf, type Chain, type QueuedMob, type Run, type StepRun } from './state';
import { CHAIN_SAVE_WAIT_MS, type ChainStepCause } from './types';

type Point = { readonly x: number; readonly z: number };
const metres = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Players of the level within `radiusM` of the middle of a step. */
export function playersWithin(
  ctx: SimContext,
  chain: EventChain,
  { place: { center } }: ChainStep,
  radiusM: number,
): EntityId[] {
  const { world } = ctx;
  return world
    .query(Player, Position, InZone)
    .filter(
      (entity) =>
        world.require(entity, InZone).zoneId === chain.zone &&
        metres(world.require(entity, Position), center) <= radiusM &&
        mayTakePart(world, entity, chain.min_level),
    );
}

/** Characters that count for the size of a step: players of the level around its place. */
export const fightersAround = (ctx: SimContext, chain: EventChain, step: ChainStep): number =>
  playersWithin(ctx, chain, step, chain.scale.radius_m).length;

/** The creatures of a wave for the characters that are there when it begins. */
function mobsOf(chain: EventChain, step: ChainStep): Run['mobsOf'] {
  return (ctx, index) => {
    const fighters = fightersAround(ctx, chain, step);
    const wave = index + 1;
    const scaled = (mobs: Parameters<typeof scaledTemplates>[0]) =>
      scaledTemplates(mobs, chain.scale, fighters);
    switch (step.kind) {
      case 'douse':
        // One for every fire in turn: with `max_alive` no fire waits for its guards until the others lost theirs.
        return scaled(step.guards.mobs).flatMap((templateId) =>
          step.object.points.map((center): QueuedMob => ({
            templateId,
            wave,
            march: null,
            spawn: { center, radius: step.guards.radius },
          })),
        );
      case 'hunt':
        return [
          { templateId: step.target, wave, spawn: step.spawn, march: null, isTarget: true },
          ...scaled(step.companions).map((templateId): QueuedMob => ({
            templateId,
            wave,
            march: null,
            spawn: step.spawn,
          })),
        ];
      case 'defend':
        return scaled(step.waves[index]?.mobs ?? []).map((templateId) => ({
          templateId,
          wave,
          spawn: step.spawn,
          march: step.target,
        }));
    }
  };
}

/**
 * Announces a step (the slot must be free). `agoMs`: it began so long ago already, before a restart. When the sea has ended it meanwhile (`until`)
 * it is over as soon as it runs, or somebody would guard a boat that floats already for the whole time limit.
 */
export function beginStep(
  ctx: SimContext,
  chain: Chain,
  id: string,
  cause: ChainStepCause,
  agoMs = 0,
): void {
  const { content } = chain;
  const step = content.steps[id];
  if (!step) throw new Error(`events: chain "${content.id}" has no step "${id}"`);
  const waves = step.kind === 'defend' ? step.waves.length : 1;
  const plan: Run['plan'] = {
    name_key: content.name_key,
    zone: content.zone,
    announce_s: cause === 'resume' ? content.resume.announce_s : step.announce_s,
    duration_s: step.duration_s,
    wave_gap_s: step.kind === 'defend' ? step.wave_gap_s : 0,
    wave_interval_s: step.kind === 'defend' ? step.wave_interval_s : step.duration_s,
    result_s: content.result_s,
    max_alive: content.max_alive,
    contribution: content.contribution,
    reward: step.reward,
    // T2: who may help may be weaker than who starts it and counts for its size (`playersWithin`, `charactersThere`).
    min_level: content.helpers_from ?? content.min_level,
  };
  const sea = step.until && seaNowIn(ctx, content.zone);
  const clock = ctx.content.zones[content.zone]?.tide;
  beginRun(ctx, 'chain', content.id, plan, {
    waves,
    repeats: step.kind === 'defend' && step.until !== undefined,
    mobsOf: mobsOf(content, step),
    step: {
      id,
      step,
      cause,
      out: new Set(),
      reliefSent: false,
      target: null,
      targetFell: false,
      atTarget: 0,
      breachSinceMs: null,
      seaTide: step.until && sea && clock ? tideOfMomentSince(clock, sea, step.until, agoMs) : null,
      save: null,
      settled: false,
      isLast: false,
    },
  });
}

/** Tells the host what to store. Returns the number its answer must carry. */
export function announceState(ctx: SimContext, chain: Chain, awaited: boolean): number {
  const saveId = eventsStateOf(ctx.world).nextSaveId++;
  const { content, state } = chain;
  ctx.bus.emit('events.chain_changed', { chainId: content.id, saveId, awaited, state });
  return saveId;
}

/** Fresh guards for the rest, once enough fires are out. */
function sendRelief(ctx: SimContext, chain: EventChain, run: Run, own: StepRun): void {
  const { step } = own;
  if (step.kind !== 'douse' || !step.relief || own.reliefSent) return;
  if (own.out.size < step.relief.after) return;
  own.reliefSent = true;
  const center = step.object.points.find((_, point) => !own.out.has(point));
  if (!center) return;
  const fighters = fightersAround(ctx, chain, step);
  const spawn = { center, radius: step.guards.radius };
  for (const templateId of scaledTemplates(step.relief.mobs, chain.scale, fighters)) {
    run.queue.push({ templateId, wave: 1, spawn, march: null });
  }
}

/** Whether enough creatures have stood at the target for long enough. */
function isTaken(ctx: SimContext, run: Run, own: StepRun): boolean {
  const { step } = own;
  if (step.kind !== 'defend') return false;
  const { breach, target } = step;
  own.atTarget = [...run.alive].filter((entity) => {
    const at = ctx.world.get(entity, Position);
    return at !== undefined && metres(at, target) <= breach.radius_m;
  }).length;
  const now = ctx.clock.nowMs;
  if (own.atTarget < breach.mobs) own.breachSinceMs = null;
  else own.breachSinceMs ??= now;
  return own.breachSinceMs !== null && now - own.breachSinceMs >= breach.hold_s * 1000;
}

/** The clock of the sea glides all the time; the deadline follows it in steps of this (ms), or everybody would hear of it every tick. */
const SEA_STEP_MS = 1500;

/** P5 (`until`): so long until the sea ends the step, 0 = it has; Infinity when it has nothing to do with it. */
function seaLeftMs(ctx: SimContext, { zone }: EventChain, { seaTide, step }: StepRun): number {
  const sea = step.until && seaTide !== null ? seaNowIn(ctx, zone) : null;
  const clock = ctx.content.zones[zone]?.tide;
  if (!step.until || seaTide === null || !sea || !clock) return Infinity;
  return Math.max(0, untilMomentOfTideMs(clock, sea, step.until, seaTide));
}

/** The time limit, or the moment of the sea when that comes first. It is asked of the sea itself, so a jump of the clock ends the step at once. */
function isTimeOver(ctx: SimContext, chain: EventChain, run: Run, own: StepRun): boolean {
  const now = ctx.clock.nowMs;
  const leftMs = seaLeftMs(ctx, chain, own);
  const limitMs = run.startedRunningMs + run.plan.duration_s * 1000;
  const deadlineMs = Math.min(limitMs, now + leftMs);
  if (Math.abs(deadlineMs - run.deadlineMs) >= SEA_STEP_MS) run.deadlineMs = deadlineMs;
  return leftMs === 0 || now >= limitMs;
}

function resultOf(
  ctx: SimContext,
  chain: EventChain,
  run: Run,
  own: StepRun,
): 'success' | 'failure' | null {
  const { step } = own;
  let won: boolean;
  // P5: held out until the sea came. Its waves never end by themselves.
  let isHeldOut = false;
  if (step.kind === 'defend') {
    won = advanceWaves(ctx, run) && !run.repeats;
    isHeldOut = run.repeats;
  } else {
    sendRelief(ctx, chain, run, own);
    spawnQueued(ctx, run);
    won = step.kind === 'douse' ? own.out.size >= step.object.points.length : own.targetFell;
  }
  if (won) return 'success';
  if (isTaken(ctx, run, own)) return 'failure';
  if (!isTimeOver(ctx, chain, run, own)) return null;
  return isHeldOut ? 'success' : 'failure';
}

/**
 * The step is decided: its creatures leave, the result stands on the screen and the new state goes to the database. Nobody
 * is paid before the answer: a crash until then repeats the step, one after it costs a reward, and none pays twice.
 */
function closeStep(
  ctx: SimContext,
  chain: Chain,
  run: Run,
  own: StepRun,
  outcome: 'success' | 'failure',
): void {
  const now = ctx.clock.nowMs;
  removeAlive(ctx, run);
  if (outcome === 'success') run.wavesCleared = run.waves;
  run.outcome = outcome;
  run.phase = outcome;
  run.deadlineMs = now + run.plan.result_s * 1000;
  chain.state = nextState(chain.content, own.id, outcome, now);
  emitPhase(ctx, run, outcome);
  ctx.bus.emit('events.chain_step_ended', {
    chainId: run.eventId,
    step: own.id,
    runId: run.runId,
    outcome,
  });
  own.save = { id: announceState(ctx, chain, true), giveUpAtMs: now + CHAIN_SAVE_WAIT_MS };
}

/** The state is stored, or nobody answered: now the rewards. */
export function settleStep(ctx: SimContext, chain: Chain, run: Run, own: StepRun): void {
  if (own.settled) return;
  own.settled = true;
  const outcome = run.outcome === 'success' ? 'success' : 'failure';
  const share = outcome === 'success' ? 1 : chain.content.failure_share;
  const rewards = share > 0 ? planRewards(ctx, run, share) : [];
  for (const { characterId } of rewards) chain.waiting.delete(characterId);
  emitEnded(ctx, run, outcome, rewards.length);
  ctx.bus.emit('events.rewards_planned', {
    runId: run.runId,
    eventId: run.eventId,
    rewards,
    step: own.id,
    outcome,
  });
}

/** One tick of a step; true once it is over in every respect (chains.ts goes on). */
export function advanceStep(ctx: SimContext, chain: Chain, run: Run, own: StepRun): boolean {
  const now = ctx.clock.nowMs;
  if (run.phase === 'announced') {
    if (now >= run.deadlineMs) beginRunning(ctx, run, seaLeftMs(ctx, chain.content, own));
    return false;
  }
  if (run.phase === 'running') {
    const outcome = resultOf(ctx, chain.content, run, own);
    if (outcome) closeStep(ctx, chain, run, own, outcome);
    return false;
  }
  if (!own.settled && own.save && now >= own.save.giveUpAtMs) {
    ctx.bus.emit('events.chain_unsaved', { chainId: run.eventId, saveId: own.save.id });
    settleStep(ctx, chain, run, own);
  }
  return own.settled && now >= run.deadlineMs;
}

// --- the object of a step ----------------------------------------------------------------------------

/** The running step this object belongs to, null when it is of no use now. */
function stepWith(ctx: SimContext, objectId: string) {
  const run = eventsStateOf(ctx.world).runs.chain;
  const step = run?.step?.step;
  return run?.step &&
    run.phase === 'running' &&
    step?.kind === 'douse' &&
    step.object.id === objectId
    ? { run, own: run.step, object: step.object }
    : null;
}

export type EventObjectAnswer =
  { readonly point: number; readonly useMs: number } | 'not_needed' | 'level_too_low' | 'too_far';

/**
 * Whether an object of a chain can be used by this character now: the nearest open point in reach. Null = no chain has such an
 * object. Checks nothing about the character but its level and that it is a player: the channel belongs to `quests`.
 */
export function eventObjectFor(
  ctx: SimContext,
  entity: EntityId,
  objectId: string,
): EventObjectAnswer | null {
  if (!isEventObject(ctx, objectId)) return null;
  const { world } = ctx;
  const active = stepWith(ctx, objectId);
  if (!active || characterOf(world, entity) === undefined) return 'not_needed';
  const { run, own, object } = active;
  if (world.get(entity, InZone)?.zoneId !== run.plan.zone) return 'not_needed';
  if (!mayTakePart(world, entity, run.plan.min_level ?? 1)) return 'level_too_low';
  const at = world.require(entity, Position);
  const [nearest] = object.points
    .map((point, index) => ({ index, distance: metres(point, at) }))
    .filter(({ index, distance }) => !own.out.has(index) && distance <= object.use_radius_m)
    .sort((a, b) => a.distance - b.distance || a.index - b.index);
  return nearest ? { point: nearest.index, useMs: Math.round(object.use_s * 1000) } : 'too_far';
}

/** Whether an id names an object of a chain of the content. */
export function isEventObject({ content }: Pick<SimContext, 'content'>, objectId: string): boolean {
  return chainOfObject(content.events, objectId) !== undefined;
}

/** Whether this point still waits for somebody. */
export function isEventPointOpen(ctx: SimContext, objectId: string, point: number): boolean {
  const active = stepWith(ctx, objectId);
  return active !== null && point < active.object.points.length && !active.own.out.has(point);
}

/** A channel ran through: the point is used up, everybody who worked at it earns the points. False = it was no use. */
export function useEventObject(
  ctx: SimContext,
  entities: readonly EntityId[],
  objectId: string,
  point: number,
): boolean {
  const active = stepWith(ctx, objectId);
  if (!active || !isEventPointOpen(ctx, objectId, point)) return false;
  const { run, own, object } = active;
  own.out.add(point);
  // Whoever was still on the way to guard it does not come any more.
  const gone = object.points[point];
  run.queue = run.queue.filter(({ spawn }) => spawn.center !== gone);
  const helpers = entities.filter((entity) =>
    mayTakePart(ctx.world, entity, run.plan.min_level ?? 1),
  );
  for (const entity of helpers) {
    const character = characterOf(ctx.world, entity);
    if (character !== undefined) {
      addPoints(ctx, run, entity, character, run.plan.contribution.object_points ?? 0);
    }
  }
  ctx.bus.emit('events.object_used', {
    runId: run.runId,
    eventId: run.eventId,
    step: own.id,
    objectId,
    point,
    entities: helpers,
    left: object.points.length - own.out.size,
  });
  return true;
}
