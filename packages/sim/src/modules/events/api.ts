/**
 * Queries of the `events` module (M5.1, docs/milestones/M5.1.md §6.1.4) over the module state
 * (state.ts). Read-only; the server adapter and the tools use them.
 */
import type { EntityId, World } from '../../core';
import { EventMob } from './components';
import { pendingPlans } from './rewards';
import { eligibilityThreshold, eventsStateOf, flooredPoints, totalPoints, type Run } from './state';
import type { ContributionView, EventRewardPlan, EventRunView, XpBoostView } from './types';

/** The current run, or null (no run, or the last one ended). */
export function eventRunOf(world: World): EventRunView | null {
  const { run } = eventsStateOf(world);
  if (!run) return null;
  return {
    runId: run.runId,
    eventId: run.eventId,
    nameKey: run.invasion.name_key,
    phase: run.phase,
    wave: run.waveIndex + 1,
    waves: run.invasion.waves.length,
    mobsLeft: run.alive.size,
    deadlineMs: run.deadlineMs,
    outcome: run.outcome,
  };
}

/**
 * M4.16: while a run with `threshold_cap` goes on, `eligible` means the cap is reached, i.e. the part is
 * safe. The share alone would say yes after the first blow and take it back as the others fight on.
 */
function viewOf(run: Run, characterId: string, total: number): ContributionView {
  const points = flooredPoints(run.points.get(characterId) ?? 0);
  const cap = run.phase === 'running' ? run.invasion.reward.threshold_cap : undefined;
  const needed = cap ?? eligibilityThreshold(run, total);
  return {
    characterId,
    points,
    share: total > 0 ? points / total : 0,
    eligible: points > 0 && points >= needed,
  };
}

/** Own contribution in the current run; null without a run or without points. */
export function contributionOf(world: World, characterId: string): ContributionView | null {
  const { run } = eventsStateOf(world);
  if (!run) return null;
  const view = viewOf(run, characterId, totalPoints(run));
  return view.points > 0 ? view : null;
}

/** Every contributor of the current run with points > 0, characterId ascending (server, tools). */
export function contributionsOf(world: World): ContributionView[] {
  const { run } = eventsStateOf(world);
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

/** True for invasion mobs. */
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
