import { describe, expect, it } from 'vitest';
import type { TutorialStep } from '@ronnage/content-schema';
import { testTutorial } from './test-fixtures';
import {
  applyEvent,
  currentStep,
  dismiss,
  freshProgress,
  initialState,
  isActive,
  isFinished,
  MAX_SAMPLE_DISTANCE_M,
  stepNumber,
  type TutorialEvent,
  type TutorialState,
} from './tutorial-model';

const tutorial = testTutorial();

/** Applies events in order and returns the final state and the completed step ids. */
function play(events: TutorialEvent[], start?: TutorialState) {
  let state = start ?? initialState(freshProgress(tutorial));
  const completed: string[] = [];
  let finished = false;
  for (const event of events) {
    const outcome = applyEvent(tutorial, state, event);
    state = outcome.state;
    if (outcome.completed) completed.push(outcome.completed);
    finished ||= outcome.finished;
  }
  return { state, completed, finished };
}

const walk = (metres: number, running = false): TutorialEvent[] =>
  Array.from({ length: Math.round(metres / 0.5) }, () => ({
    type: 'moved',
    distanceM: 0.5,
    running,
  }));

describe('tutorial model', () => {
  it('starts at the first step', () => {
    const progress = freshProgress(tutorial);
    expect(progress).toEqual({ version: 1, done: [], dismissed: false });
    expect(freshProgress(tutorial, true).restarted).toBe(true);
    expect(currentStep(tutorial, progress)?.id).toBe('move');
    expect(stepNumber(tutorial, progress)).toEqual({ step: 1, total: 6 });
    expect(isActive(tutorial, progress)).toBe(true);
  });

  it('move: accumulates walked or run distance until distance_m', () => {
    const half = play(walk(7.5));
    expect(half.completed).toEqual([]);
    expect(half.state.distanceM).toBeCloseTo(7.5);
    const done = play([{ type: 'moved', distanceM: 0.5, running: true }], half.state);
    expect(done.completed).toEqual(['move']);
    expect(done.state.distanceM).toBe(0);
    expect(currentStep(tutorial, done.state.progress)?.id).toBe('run');
  });

  it('run: only distance covered while running counts', () => {
    const atRun = play(walk(8)).state;
    const walking = play(walk(20), atRun);
    expect(walking.completed).toEqual([]);
    expect(walking.state).toBe(atRun);
    const running = play(walk(10, true), atRun);
    expect(running.completed).toEqual(['run']);
  });

  it('ignores broken or teleport-sized samples', () => {
    const start = initialState(freshProgress(tutorial));
    for (const distanceM of [0, -1, Number.NaN, Infinity, MAX_SAMPLE_DISTANCE_M + 0.01]) {
      expect(applyEvent(tutorial, start, { type: 'moved', distanceM, running: true }).state).toBe(
        start,
      );
    }
  });

  it('target, auto_attack and open_panel complete their step in order', () => {
    const atTarget = play([...walk(8), ...walk(10, true)]).state;
    const result = play(
      [
        { type: 'auto_attack' }, // not yet: the target step waits
        { type: 'open_panel', panel: 'map' },
        { type: 'target' },
        { type: 'target' }, // the attack step ignores it
        { type: 'auto_attack' },
        { type: 'open_panel', panel: 'character' }, // the map step wants the map
        { type: 'open_panel', panel: 'map' },
        { type: 'open_panel', panel: 'character' },
      ],
      atTarget,
    );
    expect(result.completed).toEqual(['target', 'attack', 'map', 'character']);
    expect(result.finished).toBe(true);
    expect(isFinished(tutorial, result.state.progress)).toBe(true);
    expect(isActive(tutorial, result.state.progress)).toBe(false);
    expect(stepNumber(tutorial, result.state.progress)).toEqual({ step: 6, total: 6 });
    // Nothing happens after the end.
    expect(applyEvent(tutorial, result.state, { type: 'target' }).state).toBe(result.state);
  });

  it('a dismissed guide ignores events', () => {
    const state = dismiss(initialState(freshProgress(tutorial)));
    expect(state.progress.dismissed).toBe(true);
    expect(isActive(tutorial, state.progress)).toBe(false);
    expect(play(walk(10), state).completed).toEqual([]);
  });

  it('skips done ids of removed steps and goes on after the last done one', () => {
    const progress = { version: 1, done: ['gone', 'move', 'target'], dismissed: false };
    // `run` was added after this player got further: he does not go back to it.
    expect(currentStep(tutorial, progress)?.id).toBe('attack');
    expect(stepNumber(tutorial, progress)).toEqual({ step: 4, total: 6 });
    const result = play([...walk(10, true), { type: 'auto_attack' }], initialState(progress));
    expect(result.completed).toEqual(['attack']);
  });

  it('a finished guide stays finished when a step is added to it (M4.16)', () => {
    const talk = { ...tutorial.steps[0], id: 'talk', trigger: { type: 'talk' } } as TutorialStep;
    const [move, ...rest] = tutorial.steps as [TutorialStep, ...TutorialStep[]];
    const longer = { ...tutorial, steps: [move, talk, ...rest] };
    const done = tutorial.steps.map(({ id }) => id);
    expect(isActive(longer, { version: 1, done, dismissed: false })).toBe(false);
    const fresh = initialState({ version: 1, done: ['move'], dismissed: false });
    expect(currentStep(longer, fresh.progress)?.id).toBe('talk');
    expect(applyEvent(longer, fresh, { type: 'talk' }).completed).toBe('talk');
  });
});
