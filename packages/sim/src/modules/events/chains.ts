/**
 * R2.3 (docs/modules/events.md, "Řetěz"): the life of a chain around its steps: it starts by somebody being there, goes from
 * step to step, leaves an aftermath and rests; what a restart brings back and what the staff does to it.
 */
import { mayBeginAgain, mayStartNow } from '@ronnage/shared';
import { createRng, type EntityId, type SimContext } from '../../core';
import { Player } from '../presence';
import { InZone, Position, seaNowIn } from '../spatial';
import { holdRespawns, removeMob, slotsOfBand, spawnMobAt } from '../spawn';
import { isAlive } from '../vitals';
import { atRest, FRESH_CHAIN, inStep, restoredState } from './chain';
import { advanceStep, announceState, beginStep, playersWithin, settleStep } from './chain-run';
import { EventMob } from './components';
import { mayTakePart } from './contribution';
import { emitEnded, endRun, removeAlive } from './run';
import { eventsStateOf, type Chain, type Run, type StepRun } from './state';
import {
  CHAIN_SCAN_MS,
  EVENT_SPAWN_SEED_STREAM,
  eventStreamSeed,
  SPAWN_SALT,
  type ChainRestorePayload,
  type ChainStepCause,
  type EventStopReason,
} from './types';

/** The chains of the content; without any this costs one look at the content. */
export function chainsOf(ctx: SimContext): Map<string, Chain> {
  const state = eventsStateOf(ctx.world);
  state.chains ??= new Map(
    (ctx.content.events?.chains ?? []).map((content) => [
      content.id,
      {
        content,
        state: FRESH_CHAIN,
        present: new Map(),
        resumeUntilMs: null,
        hastened: new Map(),
        waiting: new Set(),
        aftermath: null,
      },
    ]),
  );
  return state.chains;
}

// --- aftermath -----------------------------------------------------------------------------------------

/** Every slot some aftermath holds back. */
function updateHeldSlots(ctx: SimContext): void {
  const held = [...chainsOf(ctx).values()].flatMap(({ aftermath }) => [
    ...(aftermath?.heldSlots ?? []),
  ]);
  holdRespawns(ctx.world, new Set(held));
}

function beginAftermath(ctx: SimContext, chain: Chain): void {
  const { content, state } = chain;
  const lasting = state.aftermath && content.aftermaths[state.aftermath.id];
  if (!state.aftermath || !lasting || state.aftermath.untilMs <= ctx.clock.nowMs) return;
  const { id, untilMs } = state.aftermath;
  const { respawn, patrols = [] } = lasting;
  const heldSlots = new Set(
    respawn
      ? slotsOfBand(ctx, content.zone, respawn.band).filter(
          (_, index) => index % respawn.keep_every !== 0,
        )
      : [],
  );
  const patrol = new Set<EntityId>();
  const runId = eventsStateOf(ctx.world).nextRunId++;
  const rng = createRng(eventStreamSeed(ctx, EVENT_SPAWN_SEED_STREAM, runId, SPAWN_SALT));
  for (const { mobs, spawn } of patrols) {
    for (const { mob, count } of mobs) {
      for (let i = 0; i < count; i++) {
        const r = spawn.radius * Math.sqrt(rng.next());
        const a = rng.float(0, 2 * Math.PI);
        const entity = spawnMobAt(ctx, {
          templateId: mob,
          zoneId: content.zone,
          x: spawn.center.x + r * Math.sin(a),
          z: spawn.center.z + r * Math.cos(a),
          heading: a,
        });
        if (entity === null) continue;
        ctx.world.add(entity, EventMob, { runId, wave: 0 });
        patrol.add(entity);
        ctx.bus.emit('events.mob_spawned', { entity, runId, wave: 0 });
      }
    }
  }
  chain.aftermath = { id, patrol, heldSlots };
  updateHeldSlots(ctx);
  ctx.bus.emit('events.aftermath_changed', { chainId: content.id, aftermath: id, untilMs });
}

function endAftermath(ctx: SimContext, chain: Chain): void {
  const { aftermath, content } = chain;
  if (!aftermath) return;
  chain.aftermath = null;
  chain.state = { ...chain.state, aftermath: null };
  for (const entity of aftermath.patrol) {
    // A corpse stays where it is, the module `spawn` clears it away.
    if (ctx.world.exists(entity) && isAlive(ctx.world, entity)) removeMob(ctx, entity);
  }
  updateHeldSlots(ctx);
  ctx.bus.emit('events.aftermath_changed', {
    chainId: content.id,
    aftermath: null,
    untilMs: null,
  });
}

// --- start, rest, stop ---------------------------------------------------------------------------------

/** From the first step. The caller has checked that the slot is free. */
export function startChain(ctx: SimContext, chain: Chain, cause: ChainStepCause): void {
  endAftermath(ctx, chain);
  chain.present.clear();
  chain.resumeUntilMs = null;
  chain.state = inStep(chain.content.start);
  announceState(ctx, chain, false);
  beginStep(ctx, chain, chain.content.start, cause);
}

/** The chain is over: the aftermath begins, and whoever still waits for the event gets a short pause. */
function rest(ctx: SimContext, chain: Chain): void {
  if (chain.waiting.size > 0) {
    chain.waiting.clear();
    shortenPause(ctx, chain);
  }
  beginAftermath(ctx, chain);
}

function shortenPause(ctx: SimContext, chain: Chain): void {
  const soon = ctx.clock.nowMs + chain.content.contract_pause_s * 1000;
  if (chain.state.nextAtMs <= soon) return;
  chain.state = { ...chain.state, nextAtMs: soon };
  announceState(ctx, chain, false);
}

/**
 * Somebody took a contract or a quest for this event on `day`: the rest of the pause is short, or the next pause when the
 * event runs and brings the character nothing any more. Once per character and day, or giving a contract back and taking it
 * again would call the chain for ever.
 */
export function hastenChain(
  ctx: SimContext,
  chainId: string,
  characterId: string,
  day: string,
): void {
  const chain = chainsOf(ctx).get(chainId);
  if (!chain || chain.hastened.get(characterId) === day) return;
  chain.hastened.set(characterId, day);
  if (chain.state.step === null && !stepOf(ctx, chain)) shortenPause(ctx, chain);
  else chain.waiting.add(characterId);
}

/** The running step of this chain. */
function stepOf(ctx: SimContext, chain: Chain): { run: Run; own: StepRun } | null {
  const run = eventsStateOf(ctx.world).runs.chain;
  return run?.step && run.eventId === chain.content.id ? { run, own: run.step } : null;
}

/** A step is over: the next one, or the rest. */
function goOn(ctx: SimContext, chain: Chain, run: Run, own: StepRun): void {
  endRun(ctx, run);
  if (own.isLast) {
    chain.state = atRest(chain.content, ctx.clock.nowMs);
    announceState(ctx, chain, false);
  }
  const { step } = chain.state;
  if (step === null) rest(ctx, chain);
  else if (eventsStateOf(ctx.world).chainsHeld) waitForSomebody(ctx, chain);
  else beginStep(ctx, chain, step, 'step');
}

/** The step begins again once somebody is there. A chain that only a command starts has nobody to wait for: it is over. */
function waitForSomebody(ctx: SimContext, chain: Chain, ageMs = 0): void {
  const { content } = chain;
  if (content.presence) {
    chain.resumeUntilMs = ctx.clock.nowMs + content.resume.max_age_s * 1000 - ageMs;
  } else {
    chain.state = atRest(content, ctx.clock.nowMs);
  }
}

/**
 * `events.stop` of a chain. The staff ends the whole chain without an aftermath; a closing zone ends only the run, the step
 * stays stored and begins again. While a result is shown its reward is already earned: it still comes, only the display
 * ends. False = there was nothing to stop.
 */
export function stopChain(ctx: SimContext, chain: Chain, reason: EventStopReason): boolean {
  const now = ctx.clock.nowMs;
  const byStaff = reason === 'gm' || reason === 'cli';
  const running = stepOf(ctx, chain);
  if (!running) {
    if (!byStaff || (chain.state.step === null && !chain.aftermath)) return false;
    chain.resumeUntilMs = null;
    endAftermath(ctx, chain);
    if (chain.state.step !== null) chain.state = atRest(chain.content, now);
    announceState(ctx, chain, false);
    return true;
  }
  const { run, own } = running;
  if (run.phase === 'success' || run.phase === 'failure') {
    own.isLast ||= byStaff;
    run.deadlineMs = now;
    if (own.settled) goOn(ctx, chain, run, own);
    return true;
  }
  removeAlive(ctx, run);
  run.outcome = byStaff ? 'stopped' : 'aborted';
  emitEnded(ctx, run, run.outcome, 0);
  ctx.bus.emit('events.chain_step_ended', {
    chainId: run.eventId,
    step: own.id,
    runId: run.runId,
    outcome: run.outcome,
  });
  endRun(ctx, run);
  if (byStaff) chain.state = atRest(chain.content, now);
  else waitForSomebody(ctx, chain);
  // Also unchanged: the row is now as old as this moment, and its age decides after the restart.
  announceState(ctx, chain, false);
  return true;
}

/** `events.chain_saved`: false when nobody waits for this answer (any more). */
export function chainSaved(ctx: SimContext, chain: Chain, saveId: number): boolean {
  const running = stepOf(ctx, chain);
  if (!running || running.own.settled || running.own.save?.id !== saveId) return false;
  settleStep(ctx, chain, running.run, running.own);
  return true;
}

/** `events.chain_restore`; the caller has checked that the chain does not run. */
export function restoreChain(
  ctx: SimContext,
  chain: Chain,
  stored: Omit<ChainRestorePayload, 'chainId'>,
): void {
  endAftermath(ctx, chain);
  chain.state = restoredState(chain.content, stored, ctx.clock.nowMs);
  chain.resumeUntilMs = null;
  if (chain.state.step !== null) waitForSomebody(ctx, chain, Math.max(0, stored.ageMs));
  else beginAftermath(ctx, chain);
  // A step that was given up must not come back after the next restart.
  if (stored.step !== null && chain.state.step === null) announceState(ctx, chain, false);
}

// --- every tick ----------------------------------------------------------------------------------------

/** Characters in the area of the chain that may start it. */
function charactersThere(ctx: SimContext, { content }: Chain): string[] {
  const { world } = ctx;
  const rect = ctx.content.zones[content.zone]?.areas.find(
    ({ id }) => id === content.presence?.area,
  )?.rect;
  if (!rect) return [];
  return world.query(Player, Position, InZone).flatMap((entity) => {
    const { x, z } = world.require(entity, Position);
    const isThere =
      world.require(entity, InZone).zoneId === content.zone &&
      x >= rect.x &&
      x < rect.x + rect.width &&
      z >= rect.z &&
      z < rect.z + rect.depth &&
      mayTakePart(world, entity, content.min_level);
    return isThere ? [world.require(entity, Player).characterId] : [];
  });
}

/** Looks who is there: goes on with a step after a restart, or starts the chain. */
function scan(ctx: SimContext, chain: Chain): void {
  const state = eventsStateOf(ctx.world);
  const now = ctx.clock.nowMs;
  const { content, present } = chain;
  const sea = content.start_tide ? seaNowIn(ctx, content.zone) : null;
  if (state.chainsHeld || state.runs.chain !== null) return present.clear();
  if (chain.state.step !== null && now >= (chain.resumeUntilMs ?? 0)) {
    // Nobody came back to it.
    chain.resumeUntilMs = null;
    chain.state = atRest(content, now);
    announceState(ctx, chain, false);
    return rest(ctx, chain);
  }
  const there = new Set(charactersThere(ctx, chain));
  if (chain.state.step !== null) {
    // Whoever stands where the step is waits for it, too, also when its place reaches out of the area.
    const step = content.steps[chain.state.step];
    const agoMs = content.resume.max_age_s * 1000 - ((chain.resumeUntilMs ?? now) - now);
    // P5: the first step belongs to its tide; whoever comes too late for it waits until the chain rests.
    if (chain.state.step === content.start && !mayBeginAgain(content, sea, agoMs)) return;
    const isAtStep = step && playersWithin(ctx, content, step, step.place.radius).length > 0;
    if (there.size === 0 && !isAtStep) return;
    chain.resumeUntilMs = null;
    // The state is the same, but the row is as old as this moment from now on: a second crash begins the step again, too.
    announceState(ctx, chain, false);
    return beginStep(ctx, chain, chain.state.step, 'resume', agoMs);
  }
  for (const character of present.keys()) if (!there.has(character)) present.delete(character);
  for (const character of there) if (!present.has(character)) present.set(character, now);
  const stayMs = (content.presence?.stay_s ?? 0) * 1000;
  const longEnough = [...present.values()].some((since) => now - since >= stayMs);
  if (!longEnough || now < chain.state.nextAtMs || !mayStartNow(content, sea)) return;
  startChain(ctx, chain, 'presence');
}

/** The part of `events.run` that belongs to chains: the running step, aftermaths, and once a second who is there. */
export function advanceChains(ctx: SimContext): void {
  const chains = chainsOf(ctx);
  if (chains.size === 0) return;
  const state = eventsStateOf(ctx.world);
  const now = ctx.clock.nowMs;
  const run = state.runs.chain;
  const running = run && chains.get(run.eventId);
  if (run?.step && running && advanceStep(ctx, running, run, run.step)) {
    goOn(ctx, running, run, run.step);
  }
  for (const chain of chains.values()) {
    if (chain.aftermath && now >= (chain.state.aftermath?.untilMs ?? 0)) endAftermath(ctx, chain);
  }
  if (now < state.nextScanAtMs) return;
  state.nextScanAtMs = now + CHAIN_SCAN_MS;
  for (const chain of chains.values()) if (chain.content.presence) scan(ctx, chain);
}
