import { describe, expect, it } from 'vitest';
import { DYNAMIC_RESOLUTION_MIN_SCALE, DynamicResolution } from './dynamic-resolution';
import { BELIEVED_S, SlowPicture } from './slow-picture';

/** A computer with a screen of `hz`: a picture takes `ms(scale)` and is shown with the next call of the screen; meanwhile the next one is drawn. */
function computer(ms: (scale: number) => number, { hz = 60, workMs = 4, pace = 1 } = {}) {
  const size = new DynamicResolution(55, () => false);
  if (pace < 1) size.fit(1, 1, pace * 60);
  const slow = new SlowPicture();
  let readyMs = 0;
  let shownMs = 0;
  let playedS = 0;
  const load = { ms, workMs };
  return {
    slow,
    load,
    size,
    /** Plays for so long, or until it is found too slow; how long that was since the beginning (s), null = it was not. */
    play(seconds: number): number | null {
      for (const endS = playedS + seconds; playedS < endS;) {
        const step = 1000 / hz;
        readyMs = Math.max(readyMs, shownMs - step) + load.ms(size.scale);
        const nextMs = Math.max(shownMs + step, Math.ceil(readyMs / step - 1e-6) * step);
        const dtS = (nextMs - shownMs) / 1000;
        shownMs = nextMs;
        playedS += dtS;
        slow.push(dtS, load.workMs / 1000, size.scale <= DYNAMIC_RESOLUTION_MIN_SCALE, pace);
        size.push(dtS);
        if (slow.rate !== null) return playedS;
      }
      return null;
    },
  };
}
/** Three quarters of the time go with the points of the picture. */
const pixels = (ms: number) => (scale: number) => ms * (0.25 + 0.75 * scale * scale);

describe('SlowPicture', () => {
  it('speaks after about 10 to 15 s of a computer that is clearly too slow', () => {
    for (const ms of [60, 80, 120]) {
      const at = computer(pixels(ms)).play(60);
      expect(at, `${ms} ms`).toBeGreaterThan(9);
      expect(at, `${ms} ms`).toBeLessThan(15);
    }
  });

  it('says how many pictures the smallest picture makes', () => {
    const one = computer(pixels(80));
    one.play(60);
    expect(one.slow.rate).toBeCloseTo(1000 / pixels(80)(0.75), 0);
  });

  it('takes longer where it is only a little slow', () => {
    const at = computer(pixels(40)).play(120);
    expect(at).toBeGreaterThan(20);
    expect(at).toBeLessThan(35);
  });

  it('never speaks where about 45 pictures or more are left, on any screen', () => {
    for (const hz of [60, 75, 120, 144, 165, 240])
      for (const fps of [44, 45, 50, 58])
        expect(computer(() => 1000 / fps, { hz }).play(300), `${fps} on ${hz}`).toBeNull();
  });

  it('is patient with a slow moment, and believes one that lasts', () => {
    const one = computer(pixels(10));
    for (let i = 0; i < 20; i++) {
      one.load.ms = pixels(70);
      expect(one.play(6)).toBeNull();
      one.load.ms = pixels(10);
      expect(one.play(20)).toBeNull();
    }
    one.load.ms = pixels(70);
    expect(one.play(20)).not.toBeNull();
  });

  it('a stall says nothing, however many there are among good pictures', () => {
    const slow = new SlowPicture();
    for (let i = 0; i < 200; i++) {
      slow.push(0.7, 0.7, true);
      for (let j = 0; j < 20; j++) slow.push(1 / 60, 0.004, true);
    }
    expect(slow.rate).toBeNull();
    // One long sleep neither.
    slow.push(500, 0, true);
    expect(slow.rate).toBeNull();
  });

  it('a game that crawls is no stall: without a graphics card no picture would ever count', () => {
    for (const [ms, latest] of [
      [250, 15],
      [600, 15],
      [1500, 15],
    ] as const) {
      const at = computer(() => ms).play(60);
      expect(at, `${ms} ms`).toBeGreaterThan(5);
      expect(at, `${ms} ms`).toBeLessThan(latest);
    }
  });

  it('24, 25, 30 and 40 pictures held from outside are no slow computer', () => {
    for (const [hz, every] of [
      [30, 1],
      [60, 2],
      [120, 4],
      [120, 3],
      [24, 1],
      [50, 2],
      [144, 4],
    ] as const) {
      const one = computer(pixels(12), { hz: hz / every });
      expect(one.play(600), `${hz}/${every}`).toBeNull();
      // One lost picture a second changes nothing.
      for (let i = 0; i < 100; i++) {
        one.slow.push((2 * every) / hz, 0.004, true);
        expect(one.play(1)).toBeNull();
      }
    }
  });

  it('nearly 30 even pictures of a busy graphics card are slow', () => {
    // As Chrome drew them (60 Hz, the card needed 33 ms), in calls of the screen.
    const drawn =
      '22222223212222322322222212222222222222222221222222132222122222222222212222222322232';
    const slow = new SlowPicture();
    let playedS = 0;
    for (let i = 0; slow.rate === null && playedS < 60; i++) {
      const dtS = Number(drawn[i % drawn.length]) / 60;
      playedS += dtS;
      slow.push(dtS, 0.006, true);
    }
    expect(playedS).toBeLessThan(25);
  });

  it('30 even pictures are slow all the same when the page itself is that busy', () => {
    const one = computer(() => 25, { workMs: 25 });
    expect(one.play(60)).not.toBeNull();
  });

  it('a held screen on a computer that cannot fill it is slow', () => {
    expect(computer(pixels(75), { hz: 30 }).play(60)).not.toBeNull();
  });

  it('„Šetřit baterii“: 30 are what the player wants, 18 are too few', () => {
    expect(computer(pixels(12), { hz: 30, pace: 0.5 }).play(300)).toBeNull();
    expect(computer(() => 36, { hz: 60, pace: 0.5 }).play(300)).toBeNull();
    expect(computer(() => 55, { hz: 60, pace: 0.5 }).play(60)).not.toBeNull();
  });

  it('counts only the smallest picture', () => {
    const slow = new SlowPicture();
    for (let i = 0; i < 6000; i++) slow.push(1 / 20 + (i % 3) / 100, 0.004, false);
    expect(slow.rate).toBeNull();
  });

  it('a pause keeps what was found, a new beginning does not', () => {
    const one = computer(pixels(80));
    one.play(9);
    one.slow.hold();
    expect(one.play(7)).not.toBeNull();
    one.slow.hold();
    expect(one.slow.rate).not.toBeNull();
    one.slow.reset();
    expect(one.slow.rate).toBeNull();
    one.size.reset();
    expect(one.play(9)).toBeNull();
  });

  it('forgets a slow time as soon as the computer keeps up', () => {
    const one = computer(pixels(80));
    one.play(60);
    for (let i = 0; i < 60 * BELIEVED_S; i++) one.slow.push(1 / 60, 0.004, true);
    expect(one.slow.rate).toBeNull();
  });
});
