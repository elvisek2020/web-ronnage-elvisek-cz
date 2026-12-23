import { describe, expect, it } from 'vitest';
import { FpsWindow, PhotoReadinessTracker } from './photo-readiness';

describe('photo mode readiness (M6.2 §11.10)', () => {
  const frame = (calls: number, pendingLoads = 0, sceneReady = true, pendingWork = 0) => ({
    sceneReady,
    pendingLoads,
    pendingWork,
    calls,
    triangles: calls * 10,
    dtS: 1 / 60,
  });

  it('waits for the scene, idle loads and stable stats', () => {
    const tracker = new PhotoReadinessTracker({ minFrames: 5, stableFrames: 3, timeoutS: 60 });
    expect(tracker.frame(frame(1, 0, false))).toBe(false);
    for (let i = 0; i < 4; i++) expect(tracker.frame(frame(10 + i))).toBe(false);
    // A pending load resets the count; three identical frames after it make the view ready.
    expect(tracker.frame(frame(20, 2))).toBe(false);
    expect(tracker.frame(frame(20))).toBe(false);
    expect(tracker.frame(frame(20))).toBe(false);
    expect(tracker.frame(frame(20))).toBe(true);
    expect(tracker.ready).toBe(true);
    expect(tracker.timedOut).toBe(false);
  });

  it('waits for the jobs of the world scene (M6.3: terrain, vegetation, town)', () => {
    const tracker = new PhotoReadinessTracker({ minFrames: 1, stableFrames: 2, timeoutS: 60 });
    for (let i = 0; i < 6; i++) expect(tracker.frame(frame(20, 0, true, 3))).toBe(false);
    expect(tracker.frame(frame(20))).toBe(false);
    expect(tracker.frame(frame(20))).toBe(true);
  });

  it('times out instead of blocking forever', () => {
    const tracker = new PhotoReadinessTracker({ minFrames: 5, stableFrames: 3, timeoutS: 1 });
    let ready = false;
    for (let i = 0; i < 70 && !ready; i++) ready = tracker.frame(frame(i));
    expect(ready).toBe(true);
    expect(tracker.timedOut).toBe(true);
  });

  it('measures fps over a window', () => {
    const fps = new FpsWindow(4);
    for (let i = 0; i < 6; i++) fps.push(1 / 50);
    fps.push(0);
    expect(fps.fps).toBe(50);
  });
});
