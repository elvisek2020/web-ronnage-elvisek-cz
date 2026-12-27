/**
 * Queries of the `events` module (M5.1, docs/milestones/M5.1.md §6.1.4) over the module state
 * (state.ts). Read-only; the server adapter and the tools use them.
 */
import type { EntityId, World } from '../../core';
import { EventMob } from './components';
import { pendingPlans } from './rewards';
import {
  eligibilityThreshold,
  eventsStateOf,
  flooredPoints,
  totalPoints,
  type Run,
  type RunSlot,
} from './state';
import type {
  ChainRunView,
  ChainState,
  ContributionView,
  EventRewardPlan,
  EventRunView,
  XpBoostView,
} from './types';

/** The current invasion, or null (none, or the last one ended). */
export function eventRunOf(world: World): EventRunView | null {
  const run = eventsStateOf(world).runs.invasion;
  return run ? viewOfRun(run) : null;
}

function viewOfRun(run: Run): EventRunView {
  return {
    runId: run.runId,
    eventId: run.eventId,
    nameKey: run.plan.name_key,
    phase: run.phase,
    wave: run.waveIndex + 1,
    waves: run.waves,
    mobsLeft: run.alive.size,
    deadlineMs: run.deadlineMs,
    outcome: run.outcome,
  };
}

/** R2.3: the running step of a chain, or null. */
export function chainRunOf(world: World): ChainRunView | null {
  const run = eventsStateOf(world).runs.chain;
  if (!run?.step) return null;
  const { id, step, cause, out, targetFell, atTarget, breachSinceMs } = run.step;
  const { need, done } = {
    douse: { need: step.kind === 'douse' ? step.object.points.length : 1, done: out.size },
    hunt: { need: 1, done: targetFell ? 1 : 0 },
    // P5: a last wave that comes again and again is beaten more than once.
    defend: { need: run.waves, done: Math.min(run.waves, run.wavesCleared) },
  }[step.kind];
  return {
    ...viewOfRun(run),
    step: id,
    cause,
    kind: step.kind,
    need,
    done,
    out: [...out].sort((a, b) => a - b),
    threat:
      step.kind === 'defend' && run.phase === 'running' && atTarget > 0
        ? {
            count: atTarget,
            need: step.breach.mobs,
            lostAtMs: breachSinceMs === null ? null : breachSinceMs + step.breach.hold_s * 1000,
          }
        : null,
  };
}

/**
 * R2.3: where a chain is besides its running step: the step that waits for somebody after a restart, the aftermath, the pause.
 * Undefined for an unknown chain, and before the first tick.
 */
export function chainStateOf(world: World, chainId: string): ChainState | undefined {
  return eventsStateOf(world).chains?.get(chainId)?.state;
}

/**
 * M4.16: while a run with `threshold_cap` goes on, `eligible` means the cap is reached, i.e. the part is
 * safe. The share alone would say yes after the first blow and take it back as the others fight on.
 */
function viewOf(run: Run, characterId: string, total: number): ContributionView {
  const points = flooredPoints(run.points.get(characterId) ?? 0);
  const cap = run.phase === 'running' ? run.plan.reward.threshold_cap : undefined;
  const needed = cap ?? eligibilityThreshold(run, total);
  return {
    characterId,
    points,
    share: total > 0 ? points / total : 0,
    eligible: points > 0 && points >= needed,
  };
}

/** Own contribution in the current run of the slot; null without a run or without points. */
export function contributionOf(
  world: World,
  characterId: string,
  slot: RunSlot = 'invasion',
): ContributionView | null {
  const run = eventsStateOf(world).runs[slot];
  if (!run) return null;
  const view = viewOf(run, characterId, totalPoints(run));
  return view.points > 0 ? view : null;
}

/** Every contributor of the current run of the slot with points > 0, characterId ascending (server, tools). */
export function contributionsOf(world: World, slot: RunSlot = 'invasion'): ContributionView[] {
  const run = eventsStateOf(world).runs[slot];
  if (!run) return [];
  const total = totalPoints(run);
  return [...run.points.keys()]
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((characterId) => viewOf(run, characterId, total))
    .filter((view) => view.points > 0);
}

/** The effective XP boost (factor 1, source null by default). */
export function xpBoostOf(world: World): XpBoostView {
  const { xpBoost } = eventsStateOf(world);
  return { factor: xpBoost.factor, source: xpBoost.source };
}

/** True for the mobs of an invasion, of a chain and of an aftermath. */
export function isEventMob(world: World, entity: EntityId): boolean {
  return world.exists(entity) && world.has(entity, EventMob);
}

/**
 * Rewards planned but not delivered yet (queued for an online character, waiting for a commit, or
 * held for an absent one), characterId ascending (invariants: rewards == eligible contributors).
 */
export function pendingEventRewards(world: World): EventRewardPlan[] {
  return pendingPlans({ world }).map((plan) => ({
    ...plan,
    items: plan.items.map((i) => ({ ...i })),
  }));
}
