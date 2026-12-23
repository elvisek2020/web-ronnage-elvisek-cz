import { describe, expect, it } from 'vitest';
import { LOADING_STAGES, LOADING_WEIGHTS, LoadingProgress } from './world-loading-model';

describe('LoadingProgress (M4.15 §5.1)', () => {
  it('has weights that make 100 %', () => {
    expect(LOADING_STAGES.reduce((sum, stage) => sum + LOADING_WEIGHTS[stage], 0)).toBe(100);
  });

  it('adds the stages up and names the one the player waits for', () => {
    const progress = new LoadingProgress();
    expect([progress.percent, progress.stage]).toEqual([0, 'assets']);
    progress.update({ assets: 0.5 });
    expect([progress.percent, progress.stage]).toEqual([25, 'assets']);
    progress.update({ assets: 1 });
    expect([progress.percent, progress.stage]).toEqual([50, 'connect']);
    progress.update({ connect: 1, scene: 0.4 });
    expect([progress.percent, progress.stage]).toEqual([70, 'scene']);
    progress.update({ scene: 1, finish: 1 });
    expect([progress.percent, progress.stage]).toEqual([100, 'finish']);
  });

  it('never goes back and says 100 % only when everything is done', () => {
    const progress = new LoadingProgress();
    progress.update({ assets: 1, connect: 1, scene: 1, finish: 0.999 });
    expect(progress.percent).toBe(99);
    // The connection dropped before the world was ready.
    progress.update({ connect: 0, scene: 0.1, finish: 0 });
    expect(progress.percent).toBe(99);
  });

  it('ignores nonsense and shares outside 0–1', () => {
    const progress = new LoadingProgress();
    progress.update({ assets: Number.NaN, connect: 7, scene: -1 });
    expect(progress.percent).toBe(10);
  });
});
