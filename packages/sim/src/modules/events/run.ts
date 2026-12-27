/**
 * Phases and waves of an invasion run (docs/milestones/M5.1.md §6.1.1–§6.1.2). Called by the
 * commands (`events.start` / `events.stop`) and the `events.run` system; never by other modules.
 */
import type { Invasion } from '@ronnage/content-schema';
import { createRng, type EntityId, type SimContext } from '../../core';
import { setMarchGoal } from '../ai';
import { removeMob, spawnMobAt } from '../spawn';
import { Health } from '../vitals';
import { EventMob } from './components';
import { planRewards } from './rewards';
import {
  eventsStateOf,
  flooredPoints,
  type Run,
  type RunPlan,
  type RunSlot,
  type StepRun,
} from './state';
import {
  EVENT_SPAWN_SEED_STREAM,
  eventStreamSeed,
  SPAWN_SALT,
  type EventOutcome,
  type EventStopReason,
} from './types';

const TWO_PI = 2 * Math.PI;

/** 1-based number of the wave that spawned last (0 while announced). */
export function waveNumber(run: Run): number {
  return run.waveIndex + 1;
}

/** `events.phase_changed` with the run's current numbers. */
export function emitPhase(ctx: SimContext, run: Run, phase: Run['phase'] | 'ended'): void {
  ctx.bus.emit('events.phase_changed', {
    runId: run.runId,
    eventId: run.eventId,
    phase,
    wave: waveNumber(run),
    waves: run.waves,
    ...(phase === 'ended' ? {} : { deadlineMs: run.deadlineMs }),
    ...(run.outcome !== null ? { outcome: run.outcome } : {}),
    ...(run.step && { step: run.step.id }),
  });
}

/** Characters with floored points > 0. */
function contributorCount(run: Run): number {
  let count = 0;
  for (const points of run.points.values()) if (flooredPoints(points) > 0) count++;
  return count;
}

/** Creates the run in phase `announced` (`events.start`); the first wave comes at the deadline. */
export function startRun(ctx: SimContext, eventId: string, invasion: Invasion): Run {
  const { spawn, target, waves } = invasion;
  return beginRun(ctx, 'invasion', eventId, invasion, {
    waves: waves.length,
    mobsOf: (_ctx, index) =>
      (waves[index]?.mobs ?? []).flatMap(({ mob, count }) =>
        Array.from({ length: count }, () => ({
          templateId: mob,
          wave: index + 1,
          spawn,
          march: target,
        })),
      ),
  });
}

/** A new run in its slot, in phase `announced`; without `announce_s` its first wave comes at once. */
export function beginRun(
  ctx: SimContext,
  slot: RunSlot,
  eventId: string,
  plan: RunPlan,
  {
    waves,
    mobsOf,
    step = null,
    repeats = false,
  }: Pick<Run, 'waves' | 'mobsOf'> & { step?: StepRun | null; repeats?: boolean },
): Run {
  const state = eventsStateOf(ctx.world);
  const runId = state.nextRunId++;
  const now = ctx.clock.nowMs;
  const run: Run = {
    slot,
    runId,
    eventId,
    plan,
    waves,
    mobsOf,
    step,
    repeats,
    phase: 'announced',
    deadlineMs: now + plan.announce_s * 1000,
    startedRunningMs: 0,
    waveIndex: -1,
    waveSpawnedAtMs: 0,
    waveClearedAtMs: null,
    queue: [],
    alive: new Set(),
    waveOf: new Map(),
    waveRemaining: [],
    wavesCleared: 0,
    points: new Map(),
    who: new Map(),
    firstHits: new Set(),
    support: new Set(),
    eventDamage: new Map(),
    lastHp: new Map(),
    outcome: null,
    closing: false,
    rng: createRng(eventStreamSeed(ctx, EVENT_SPAWN_SEED_STREAM, runId, SPAWN_SALT)),
  };
  state.runs[slot] = run;
  emitPhase(ctx, run, 'announced');
  if (plan.announce_s === 0) beginRunning(ctx, run);
  return run;
}

/** announced → running: the time limit starts, wave 1 spawns. P5: the sea may end it sooner (`leftMs` from now). */
export function beginRunning(ctx: SimContext, run: Run, leftMs = Infinity): void {
  const now = ctx.clock.nowMs;
  run.phase = 'running';
  run.startedRunningMs = now;
  run.deadlineMs = now + Math.min(run.plan.duration_s * 1000, leftMs);
  startWave(ctx, run);
  emitPhase(ctx, run, 'running');
}

/** Expands the next wave into the queue (`events.wave_started`) and spawns what `max_alive` allows. */
export function startWave(ctx: SimContext, run: Run): void {
  if (!run.repeats || run.waveIndex < run.waves - 1) run.waveIndex += 1;
  if (run.waveIndex >= run.waves) return;
  const number = waveNumber(run);
  const mobs = run.mobsOf(ctx, run.waveIndex);
  run.queue.push(...mobs);
  // Those of the same wave who are still there from its last time count on.
  run.waveRemaining[run.waveIndex] = (run.waveRemaining[run.waveIndex] ?? 0) + mobs.length;
  run.waveSpawnedAtMs = ctx.clock.nowMs;
  run.waveClearedAtMs = null;
  ctx.bus.emit('events.wave_started', {
    runId: run.runId,
    eventId: run.eventId,
    wave: number,
    waves: run.waves,
    count: run.queue.length,
  });
  spawnQueued(ctx, run);
}

/**
 * Spawns queued mobs while fewer than `max_alive` live (§6.1.2 step 3): a point in the spawn circle
 * from the run's own stream, `spawnMobAt`, EventMob, march goal (an invasion: its target). A failed
 * spawn (no walkable cell near) stays queued and is retried next tick.
 */
export function spawnQueued(ctx: SimContext, run: Run): void {
  const { world, bus } = ctx;
  const { zone, max_alive: maxAlive } = run.plan;
  while (run.queue.length > 0 && run.alive.size < maxAlive) {
    const next = run.queue[0];
    if (!next) break;
    const { spawn, march } = next;
    const r = spawn.radius * Math.sqrt(run.rng.next());
    const a = run.rng.float(0, TWO_PI);
    const entity = spawnMobAt(ctx, {
      templateId: next.templateId,
      zoneId: zone,
      x: spawn.center.x + r * Math.sin(a),
      z: spawn.center.z + r * Math.cos(a),
      heading: a,
    });
    if (entity === null) break;
    run.queue.shift();
    world.add(entity, EventMob, { runId: run.runId, wave: next.wave });
    if (march) setMarchGoal(ctx, entity, { x: march.x, z: march.z });
    run.alive.add(entity);
    run.waveOf.set(entity, next.wave);
    run.lastHp.set(entity, world.get(entity, Health)?.hp ?? 0);
    if (run.step && next.isTarget) run.step.target = entity;
    bus.emit('events.mob_spawned', { entity, runId: run.runId, wave: next.wave });
  }
}

/** Removes every living event mob of the run (stop, failure); removals are not defeats. */
export function removeAlive(ctx: SimContext, run: Run): void {
  run.closing = true;
  for (const entity of [...run.alive].sort((a, b) => a - b)) removeMob(ctx, entity);
  run.alive.clear();
  run.waveOf.clear();
  run.queue = [];
  run.closing = false;
}

/** `events.ended` for the run (once per run). */
export function emitEnded(
  ctx: SimContext,
  run: Run,
  outcome: EventOutcome,
  eligible: number,
): void {
  ctx.bus.emit('events.ended', {
    runId: run.runId,
    eventId: run.eventId,
    outcome,
    waves: run.waves,
    wavesCleared: run.wavesCleared,
    contributors: contributorCount(run),
    eligible,
    ...(run.step && { step: run.step.id }),
  });
}

/** running → success (§6.1.2 step 4): plan the rewards and start delivering them. */
export function succeed(ctx: SimContext, run: Run): void {
  run.wavesCleared = run.waves;
  run.outcome = 'success';
  const rewards = planRewards(ctx, run);
  emitEnded(ctx, run, 'success', rewards.length);
  ctx.bus.emit('events.rewards_planned', { runId: run.runId, eventId: run.eventId, rewards });
  run.phase = 'success';
  run.deadlineMs = ctx.clock.nowMs + run.plan.result_s * 1000;
  emitPhase(ctx, run, 'success');
}

/** running → failure (§6.1.2 step 5): the time ran out, the remaining mobs vanish, no rewards. */
export function fail(ctx: SimContext, run: Run): void {
  removeAlive(ctx, run);
  run.outcome = 'failure';
  emitEnded(ctx, run, 'failure', 0);
  run.phase = 'failure';
  run.deadlineMs = ctx.clock.nowMs + run.plan.result_s * 1000;
  emitPhase(ctx, run, 'failure');
}

/** success/failure display over (or a stop during it): `ended`, the run is dropped. */
export function endRun(ctx: SimContext, run: Run): void {
  const state = eventsStateOf(ctx.world);
  if (state.runs[run.slot] === run) state.runs[run.slot] = null;
  emitPhase(ctx, run, 'ended');
}

/**
 * `events.stop` (§6.1.1): announced/running → the mobs vanish, outcome `stopped` (gm, cli) or
 * `aborted` (maintenance, shutdown), no rewards, `ended`; success/failure → only `ended` (planned
 * rewards keep being delivered).
 */
export function stopRun(ctx: SimContext, run: Run, reason: EventStopReason): void {
  if (run.phase === 'announced' || run.phase === 'running') {
    removeAlive(ctx, run);
    const outcome: EventOutcome = reason === 'gm' || reason === 'cli' ? 'stopped' : 'aborted';
    run.outcome = outcome;
    emitEnded(ctx, run, outcome, 0);
  }
  endRun(ctx, run);
}

/** Bookkeeping when an event mob of the run is gone (killed or removed by someone else). */
export function mobGone(
  ctx: SimContext,
  run: Run,
  entity: EntityId,
  reason: 'killed' | 'removed',
): void {
  if (!run.alive.delete(entity)) return;
  const wave = run.waveOf.get(entity) ?? waveNumber(run);
  run.waveOf.delete(entity);
  run.lastHp.delete(entity);
  if (!run.closing) {
    const index = wave - 1;
    const remaining = (run.waveRemaining[index] ?? 0) - 1;
    run.waveRemaining[index] = Math.max(0, remaining);
    if (remaining <= 0) {
      run.wavesCleared += 1;
      if (index === run.waveIndex) run.waveClearedAtMs = ctx.clock.nowMs;
    }
    if (run.step?.target === entity) {
      run.step.target = null;
      if (reason === 'killed') run.step.targetFell = true;
    }
  }
  ctx.bus.emit('events.mob_gone', {
    entity,
    runId: run.runId,
    reason,
    mobsLeft: run.alive.size,
  });
}

/** Mobs that waited for their place, the next wave when it is time (`repeats`: the last one again); true when all waves are defeated. */
export function advanceWaves(ctx: SimContext, run: Run): boolean {
  const now = ctx.clock.nowMs;
  const { plan } = run;
  spawnQueued(ctx, run);
  const lastWave = run.waveIndex >= run.waves - 1;
  if (run.queue.length === 0 && (!lastWave || run.repeats)) {
    const cleared =
      run.alive.size === 0 &&
      run.waveClearedAtMs !== null &&
      now >= run.waveClearedAtMs + plan.wave_gap_s * 1000;
    const overdue = now >= run.waveSpawnedAtMs + plan.wave_interval_s * 1000;
    if (cleared || overdue) startWave(ctx, run);
  }
  return run.waveIndex >= run.waves - 1 && run.queue.length === 0 && run.alive.size === 0;
}

/** One `events.run` step of an invasion (§6.1.2 steps 1–6); a step of a chain has its own (chain-run.ts). */
export function advanceRun(ctx: SimContext, run: Run): void {
  const now = ctx.clock.nowMs;
  if (run.phase === 'announced') {
    if (now >= run.deadlineMs) beginRunning(ctx, run);
    return;
  }
  if (run.phase === 'running') {
    if (advanceWaves(ctx, run)) {
      succeed(ctx, run);
      return;
    }
    if (now >= run.deadlineMs) fail(ctx, run);
    return;
  }
  // success / failure: the result display.
  if (now >= run.deadlineMs) endRun(ctx, run);
}

/** Refreshes the last known HP of the alive event mobs (regeneration, leash resets). */
export function refreshLastHp(ctx: SimContext, run: Run): void {
  for (const entity of run.alive) {
    const health = ctx.world.get(entity, Health);
    if (health) run.lastHp.set(entity, health.hp);
  }
}
