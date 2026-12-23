import { describe, expect, it } from 'vitest';
import { MemoryStorage, testTutorial } from './test-fixtures';
import { TutorialSession, type TutorialView } from './tutorial-session';
import { loadProgress, restartAll, saveProgress } from './tutorial-storage';
import { restartTutorial } from './index';

const tutorial = testTutorial();

function session(storage: MemoryStorage | null = new MemoryStorage()) {
  const views: TutorialView[] = [];
  let dismissed = 0;
  const s = new TutorialSession({
    tutorial,
    storage,
    onChange: (view) => views.push(view),
    onDismissed: () => dismissed++,
  });
  return { s, storage, views, dismissedCount: () => dismissed };
}

const walk = (s: TutorialSession, metres: number, running = false) => {
  for (let i = 0; i < metres / 0.5; i++) s.event({ type: 'moved', distanceM: 0.5, running });
};

describe('tutorial session', () => {
  it('auto-starts for a new low-level character and stores the record at once', () => {
    const { s, storage } = session();
    s.start('c1', 1);
    expect(s.view).toEqual({ kind: 'step', stepIndex: 0 });
    expect(loadProgress(storage, 'c1', 1)).toEqual({ version: 1, done: [], dismissed: false });
    // A later level-up does not hide it: the record exists now.
    s.stop();
    expect(s.view).toEqual({ kind: 'hidden' });
    s.start('c1', 9);
    expect(s.view.kind).toBe('step');
  });

  it('does not auto-start above auto_start_max_level without a record', () => {
    const { s, storage } = session();
    s.start('veteran', 4);
    expect(s.view).toEqual({ kind: 'hidden' });
    expect(loadProgress(storage, 'veteran', 1)).toBeNull();
    s.start('edge', 3);
    expect(s.view.kind).toBe('step');
  });

  it('resumes stored progress and hides finished or dismissed guides', () => {
    const storage = new MemoryStorage();
    saveProgress(storage, 'a', { version: 1, done: ['move', 'run'], dismissed: false });
    saveProgress(storage, 'b', { version: 1, done: [], dismissed: true });
    saveProgress(storage, 'c', {
      version: 1,
      done: tutorial.steps.map((step) => step.id),
      dismissed: false,
    });
    // Written by an older guide version.
    saveProgress(storage, 'old', { version: 0, done: ['move'], dismissed: true });
    const { s } = session(storage);
    s.start('a', 10);
    expect(s.view).toEqual({ kind: 'step', stepIndex: 2 });
    s.start('b', 1);
    expect(s.view.kind).toBe('hidden');
    s.start('c', 1);
    expect(s.view.kind).toBe('hidden');
    // Another tutorial version counts as no record: auto-start rules apply again.
    s.start('old', 1);
    expect(s.view).toEqual({ kind: 'step', stepIndex: 0 });
  });

  it('a panel step that starts with its panel open is done at once (M4.14)', () => {
    const storage = new MemoryStorage();
    let open = true;
    const s = new TutorialSession({
      tutorial,
      storage,
      panelOpen: (panel) => open && panel === 'character',
    });
    saveProgress(storage, 'c1', {
      version: 1,
      done: ['move', 'run', 'target', 'attack'],
      dismissed: false,
    });
    s.start('c1', 1);
    expect(s.view).toEqual({ kind: 'step', stepIndex: 4 });
    // The character window was opened during an earlier step and still stands under the map.
    s.event({ type: 'open_panel', panel: 'map' });
    expect(s.view).toEqual({ kind: 'done' });
    expect(loadProgress(storage, 'c1', 1)?.done).toHaveLength(tutorial.steps.length);
    open = false;
    s.restart();
    expect(s.view).toEqual({ kind: 'step', stepIndex: 0 });
  });

  it('walks through every step, persists each one and shows the done message', () => {
    const { s, storage, views } = session();
    s.start('c1', 1);
    walk(s, 8);
    expect(s.view).toEqual({ kind: 'step', stepIndex: 1 });
    expect(loadProgress(storage, 'c1', 1)?.done).toEqual(['move']);
    walk(s, 4, true);
    expect(s.distanceM).toBeCloseTo(4);
    const before = views.length;
    walk(s, 1, true);
    expect(views.length).toBe(before); // distance only: no redraw
    walk(s, 5, true);
    s.event({ type: 'target' });
    s.event({ type: 'auto_attack' });
    s.event({ type: 'open_panel', panel: 'map' });
    s.event({ type: 'open_panel', panel: 'character' });
    expect(s.view).toEqual({ kind: 'done' });
    expect(loadProgress(storage, 'c1', 1)?.done).toEqual([
      'move',
      'run',
      'target',
      'attack',
      'map',
      'character',
    ]);
    s.doneShown();
    expect(s.view).toEqual({ kind: 'hidden' });
    // Next entry: finished, stays hidden.
    s.start('c1', 1);
    expect(s.view.kind).toBe('hidden');
  });

  it('dismiss hides, stores and notifies once', () => {
    const { s, storage, dismissedCount } = session();
    s.start('c1', 1);
    s.dismiss();
    expect(s.view.kind).toBe('hidden');
    expect(loadProgress(storage, 'c1', 1)?.dismissed).toBe(true);
    expect(dismissedCount()).toBe(1);
    s.dismiss();
    expect(dismissedCount()).toBe(1);
    s.event({ type: 'moved', distanceM: 1, running: false });
    expect(s.view.kind).toBe('hidden');
  });

  it('restart starts over at any level and survives the next entry', () => {
    const { s, storage } = session();
    s.start('vet', 12);
    expect(s.view.kind).toBe('hidden');
    s.restart();
    expect(s.view).toEqual({ kind: 'step', stepIndex: 0 });
    expect(loadProgress(storage, 'vet', 1)).toEqual({
      version: 1,
      done: [],
      dismissed: false,
      restarted: true,
    });
    s.start('vet', 12);
    expect(s.view.kind).toBe('step');
    // Outside the world restart does nothing.
    s.stop();
    s.restart();
    expect(s.view.kind).toBe('hidden');
  });

  it('restartTutorial outside the world: one character or everybody', () => {
    const storage = new MemoryStorage();
    saveProgress(storage, 'a', { version: 1, done: [], dismissed: true });
    // No baked guide in tests (__TUTORIAL__ undefined): the record is removed.
    restartTutorial(storage, 'a');
    expect(loadProgress(storage, 'a', 1)).toBeNull();

    saveProgress(storage, 'b', { version: 1, done: ['move'], dismissed: true });
    restartTutorial(storage, null);
    const { s } = session(storage);
    s.start('b', 15);
    expect(s.view).toEqual({ kind: 'step', stepIndex: 0 });
    expect(loadProgress(storage, 'b', 1)?.restarted).toBe(true);
    s.start('never-seen', 20);
    expect(s.view.kind).toBe('step');
    expect(() => restartTutorial(null, null)).not.toThrow();
  });

  it('keeps progress in memory when the storage refuses writes', () => {
    const storage = new MemoryStorage();
    storage.failWrites = true;
    const { s } = session(storage);
    s.start('c1', 1);
    walk(s, 8);
    s.stop();
    s.start('c1', 1);
    expect(s.view).toEqual({ kind: 'step', stepIndex: 1 });
    // Works without any storage too.
    const memoryOnly = session(null).s;
    memoryOnly.start('c1', 1);
    memoryOnly.dismiss();
    memoryOnly.start('c1', 1);
    expect(memoryOnly.view.kind).toBe('hidden');
  });

  it('a session without a tutorial stays hidden', () => {
    const s = new TutorialSession({ tutorial: null, storage: new MemoryStorage() });
    s.start('c1', 1);
    s.restart();
    s.event({ type: 'target' });
    expect(s.view.kind).toBe('hidden');
    expect(s.progress).toBeNull();
  });

  it('restartAll marker is ignored for characters that already have a record afterwards', () => {
    const storage = new MemoryStorage();
    restartAll(storage);
    const { s } = session(storage);
    s.start('x', 30);
    s.dismiss();
    s.start('x', 30);
    expect(s.view.kind).toBe('hidden');
  });
});
