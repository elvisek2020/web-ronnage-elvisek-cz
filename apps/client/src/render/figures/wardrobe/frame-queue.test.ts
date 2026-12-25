import { describe, expect, it } from 'vitest';
import { FrameQueue } from './frame-queue';

function setup() {
  const frames: (() => void)[] = [];
  const state = { covered: false };
  const queue = new FrameQueue(
    (callback) => frames.push(callback),
    () => state.covered,
  );
  const done: number[] = [];
  const add = (n: number) => queue.run(() => done.push(n));
  return { queue, state, done, add, frames, frame: () => frames.shift()?.() };
}

describe('FrameQueue', () => {
  it('runs one job a frame and asks for frames only while there is work', async () => {
    const { queue, done, add, frame, frames } = setup();
    const jobs = [add(1), add(2), add(3)];
    expect(done).toEqual([]);
    expect(frames).toHaveLength(1);
    frame();
    expect(done).toEqual([1]);
    frame();
    frame();
    expect(done).toEqual([1, 2, 3]);
    expect(frames).toHaveLength(0);
    expect(queue.length).toBe(0);
    await expect(Promise.all(jobs)).resolves.toEqual([1, 2, 3]);
  });

  it('runs everything at once while the world is covered', () => {
    const { state, done, add, frame } = setup();
    void add(1);
    void add(2);
    state.covered = true;
    void add(3);
    expect(done).toEqual([1, 2, 3]);
    state.covered = false;
    void add(4);
    void add(5);
    state.covered = true;
    frame();
    expect(done).toEqual([1, 2, 3, 4, 5]);
  });

  it('passes an error on and goes on', async () => {
    const { queue, done, add, frame } = setup();
    const broken = queue.run(() => {
      throw new Error('broken file');
    });
    void add(1);
    frame();
    frame();
    await expect(broken).rejects.toThrow('broken file');
    expect(done).toEqual([1]);
  });

  it('leaves out what nobody wants any more, without a frame for it', async () => {
    const { queue, done, add, frame } = setup();
    let wanted = true;
    const late = queue.run(
      () => done.push(0),
      () => wanted,
    );
    void add(1);
    void add(2);
    wanted = false;
    frame();
    await expect(late).resolves.toBeNull();
    expect(done).toEqual([1]);
    frame();
    expect(done).toEqual([1, 2]);
  });
});
