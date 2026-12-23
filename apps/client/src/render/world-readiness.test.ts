import { describe, expect, it } from 'vitest';
import {
  READY_FRAMES,
  READY_MAX_S,
  RELOCATE_M,
  SelfPlace,
  WorldReadiness,
  type ReadinessFrame,
} from './world-readiness';

const frame = (over: Partial<ReadinessFrame> = {}): ReadinessFrame => ({
  dtS: 0.016,
  placed: true,
  pieces: 0,
  files: 0,
  figure: true,
  ...over,
});

describe('WorldReadiness (M4.15 §5.2)', () => {
  it('waits for pieces, files and the own figure, compiles, draws frames, then is ready', () => {
    const ready = new WorldReadiness();
    expect(ready.frame(frame({ pieces: 3, files: 1, figure: false }))).toBe('build');
    expect(ready.frame(frame({ files: 1 }))).toBe('build');
    expect(ready.frame(frame({ figure: false }))).toBe('build');
    expect(ready.frame(frame())).toBe('compile');
    expect(ready.drew()).toBe('compile');
    ready.compiled();
    expect(ready.phase).toBe('draw');
    for (let i = 1; i < READY_FRAMES; i++) expect(ready.drew()).toBe('draw');
    expect(ready.drew()).toBe('done');
    expect(ready.outcome).toBe('ready');
  });

  it('reports a share that never falls, also when more pieces turn up', () => {
    const ready = new WorldReadiness();
    ready.frame(frame({ pieces: 10 }));
    expect(ready.share).toBe(0);
    ready.frame(frame({ pieces: 4 }));
    expect(ready.share).toBeCloseTo(0.6);
    ready.frame(frame({ pieces: 9 }));
    expect(ready.share).toBeCloseTo(0.6);
    ready.frame(frame());
    expect(ready.share).toBe(1);
  });

  it('opens after the time limit, still drawing a frame first', () => {
    const ready = new WorldReadiness();
    for (let s = 0; s < READY_MAX_S - 1; s++) {
      expect(ready.frame(frame({ dtS: 1, files: 1 }))).toBe('build');
    }
    expect(ready.frame(frame({ dtS: 1, files: 1 }))).toBe('draw');
    expect(ready.drew()).toBe('done');
    expect(ready.outcome).toBe('timeout');
  });

  it('gives up on shaders that never compile', () => {
    const ready = new WorldReadiness(2);
    expect(ready.frame(frame())).toBe('compile');
    ready.frame(frame({ dtS: 1 }));
    expect(ready.frame(frame({ dtS: 1 }))).toBe('draw');
    // The late answer changes nothing.
    ready.compiled();
    expect(ready.drew()).toBe('done');
  });

  it('does not run the clock before the character is placed or over a hidden tab', () => {
    const ready = new WorldReadiness(4);
    ready.frame(frame({ dtS: 100, placed: false }));
    expect(ready.phase).toBe('build');
    ready.frame(frame({ dtS: 100, pieces: 1 }));
    expect(ready.phase).toBe('build');
  });
});

describe('SelfPlace (M4.15 §5.4)', () => {
  it('tells a jump from walking and from the first position', () => {
    const place = new SelfPlace();
    expect(place.moveTo(500, 500)).toBe(false);
    expect(place.moveTo(503, 500)).toBe(false);
    expect(place.moveTo(503 + RELOCATE_M, 500)).toBe(false);
    expect(place.moveTo(60, 140)).toBe(true);
    expect(place.moveTo(60, 140)).toBe(false);
    expect(place.known).toEqual({ x: 60, z: 140 });
    place.forget();
    expect(place.moveTo(900, 900)).toBe(false);
  });
});
