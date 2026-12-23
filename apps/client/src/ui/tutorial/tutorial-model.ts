/**
 * M4.6 first-steps guide: the pure state machine (docs/milestones/M4.6.md §7.9). No DOM, no
 * storage, no clocks: the session (`tutorial-session.ts`) feeds it game events and stores what it
 * returns.
 *
 * Steps run strictly in order: only the current step (the first one not in `done`) listens, so
 * opening the map during the move step does not complete the later map step. `move` / `run`
 * steps accumulate distance in memory only (a reload restarts the distance of the current step,
 * finished steps stay finished).
 */
import type { Tutorial, TutorialPanel, TutorialStep } from '@ronnage/content-schema';

/**
 * One `moved` sample larger than this (metres) is ignored: a respawn, a reconnect snap or a long
 * frame hitch is not walking. Running at 9 m/s covers well under 1 m per rendered frame.
 */
export const MAX_SAMPLE_DISTANCE_M = 3;

/** What the game reports to the guide (see `TutorialEvents` in index.ts). */
export type TutorialEvent =
  | { type: 'moved'; distanceM: number; running: boolean }
  | { type: 'talk' }
  | { type: 'target' }
  | { type: 'auto_attack' }
  | { type: 'open_panel'; panel: TutorialPanel };

/** Progress of one character (what is stored, see tutorial-storage.ts). */
export interface TutorialProgress {
  /** `tutorial.version` the progress belongs to. */
  version: number;
  /** Ids of completed steps (content order is irrelevant here). */
  done: string[];
  /** The player hid the guide. */
  dismissed: boolean;
  /** Started from the settings (shown at any level). */
  restarted?: boolean;
}

/** In-memory state of the running guide. */
export interface TutorialState {
  progress: TutorialProgress;
  /** Metres accumulated for the current `move` / `run` step. */
  distanceM: number;
}

export interface TutorialStepOutcome {
  state: TutorialState;
  /** Id of the step this event completed, null when nothing changed step. */
  completed: string | null;
  /** This event completed the last open step. */
  finished: boolean;
}

/** Fresh progress (nothing done, not dismissed). */
export function freshProgress(tutorial: Tutorial, restarted = false): TutorialProgress {
  const progress: TutorialProgress = { version: tutorial.version, done: [], dismissed: false };
  if (restarted) progress.restarted = true;
  return progress;
}

export function initialState(progress: TutorialProgress): TutorialState {
  return { progress, distanceM: 0 };
}

/**
 * Index of the current step, or -1 when the guide is over. Steps are done strictly in order, so it is the
 * one after the last done: an open step before a done one was added to the guide later (M4.16) and the
 * player, who has got further, does not go back to it.
 */
export function currentStepIndex(tutorial: Tutorial, progress: TutorialProgress): number {
  const done = new Set(progress.done);
  const next = tutorial.steps.findLastIndex((step) => done.has(step.id)) + 1;
  return next < tutorial.steps.length ? next : -1;
}

export function currentStep(tutorial: Tutorial, progress: TutorialProgress): TutorialStep | null {
  const index = currentStepIndex(tutorial, progress);
  return index < 0 ? null : (tutorial.steps[index] ?? null);
}

/** Every step of the tutorial is done (ids of removed steps in `done` are ignored). */
export function isFinished(tutorial: Tutorial, progress: TutorialProgress): boolean {
  return currentStepIndex(tutorial, progress) < 0;
}

/** True when the guide should be visible for this progress (not dismissed, steps left). */
export function isActive(tutorial: Tutorial, progress: TutorialProgress): boolean {
  return !progress.dismissed && !isFinished(tutorial, progress);
}

/** Distance (metres) a `moved` sample contributes to `step`, 0 when it does not count. */
function distanceFor(step: TutorialStep, event: TutorialEvent): number {
  if (event.type !== 'moved') return 0;
  const { distanceM } = event;
  if (!Number.isFinite(distanceM) || distanceM <= 0 || distanceM > MAX_SAMPLE_DISTANCE_M) return 0;
  if (step.trigger.type === 'move') return distanceM;
  if (step.trigger.type === 'run' && event.running) return distanceM;
  return 0;
}

/** Whether `event` completes the (non-distance) `step` outright. */
function completesOutright(step: TutorialStep, event: TutorialEvent): boolean {
  switch (step.trigger.type) {
    case 'talk':
      return event.type === 'talk';
    case 'target':
      return event.type === 'target';
    case 'auto_attack':
      return event.type === 'auto_attack';
    case 'open_panel':
      return event.type === 'open_panel' && event.panel === step.trigger.panel;
    default:
      return false;
  }
}

/**
 * Applies one game event. Returns the same state object when nothing changed (cheap for the
 * per-frame `moved` calls while no distance step waits), otherwise a new state.
 */
export function applyEvent(
  tutorial: Tutorial,
  state: TutorialState,
  event: TutorialEvent,
): TutorialStepOutcome {
  const unchanged: TutorialStepOutcome = { state, completed: null, finished: false };
  if (state.progress.dismissed) return unchanged;
  const step = currentStep(tutorial, state.progress);
  if (!step) return unchanged;

  const trigger = step.trigger;
  let complete: boolean;
  let distanceM = state.distanceM;
  if (trigger.type === 'move' || trigger.type === 'run') {
    const add = distanceFor(step, event);
    if (add === 0) return unchanged;
    distanceM += add;
    complete = distanceM >= trigger.distance_m;
  } else {
    complete = completesOutright(step, event);
  }
  if (!complete) {
    return { state: { progress: state.progress, distanceM }, completed: null, finished: false };
  }
  const progress: TutorialProgress = {
    ...state.progress,
    done: [...state.progress.done, step.id],
  };
  return {
    state: { progress, distanceM: 0 },
    completed: step.id,
    finished: isFinished(tutorial, progress),
  };
}

/** Marks the guide as hidden by the player. */
export function dismiss(state: TutorialState): TutorialState {
  return { progress: { ...state.progress, dismissed: true }, distanceM: state.distanceM };
}

/** 1-based step number and total for the progress line (`ui.tutorial.progress`). */
export function stepNumber(
  tutorial: Tutorial,
  progress: TutorialProgress,
): { step: number; total: number } {
  const total = tutorial.steps.length;
  const index = currentStepIndex(tutorial, progress);
  return { step: index < 0 ? total : index + 1, total };
}
