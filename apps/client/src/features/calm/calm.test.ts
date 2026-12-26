import { afterEach, describe, expect, it } from 'vitest';
import type { MobSnapshot, PlayerSnapshot } from '../../net';
import { easeFrames, frameCap, framesEased, isFrameDue, setFrameCap } from '../../util/frame-pace';
import { Calm } from './calm';

const AFTER_MS = 3000;
const mob = (over: Partial<MobSnapshot>) =>
  ({
    id: 7,
    templateId: 'mob.wolf',
    targetId: 0,
    casting: '',
    dead: false,
    ...over,
  }) as MobSnapshot;
const player = (over: Partial<PlayerSnapshot>) =>
  ({ id: 9, targetId: 0, casting: '', dead: false, moving: false, ...over }) as PlayerSnapshot;
const still = () => {
  const calm = new Calm();
  calm.stir(0);
  return calm;
};

describe('nothing goes on', () => {
  it('only after three seconds without anything', () => {
    const calm = still();
    expect(calm.quiet(2999, AFTER_MS)).toBe(false);
    expect(calm.quiet(3000, AFTER_MS)).toBe(true);
    calm.stir(3100);
    expect(calm.quiet(3101, AFTER_MS)).toBe(false);
    expect(calm.quiet(6100, AFTER_MS)).toBe(true);
  });

  it('never while somebody in sight fights, and three seconds more', () => {
    for (const body of [
      mob({ targetId: 9 }),
      mob({ casting: 'skill.web' }),
      player({ casting: 'skill.spark' }),
    ]) {
      const calm = still();
      expect(calm.body(body)).toBe(true);
      expect(calm.quiet(60_000, AFTER_MS)).toBe(false);
      calm.body({ ...body, dead: true });
      expect(calm.quiet(62_999, AFTER_MS)).toBe(false);
      expect(calm.quiet(63_000, AFTER_MS)).toBe(true);
    }
    // Whom a player selected says nothing.
    expect(still().body(player({ targetId: 7 }))).toBe(false);
  });

  it('the time since a fight counts apart from the time since a touch', () => {
    const calm = still();
    calm.stir(9000);
    expect([calm.peaceful(9000, AFTER_MS), calm.quiet(9000, AFTER_MS)]).toEqual([true, false]);
    calm.strike(9500);
    expect(calm.peaceful(12_499, AFTER_MS)).toBe(false);
    expect(calm.peaceful(12_500, AFTER_MS)).toBe(true);
  });

  it('never while a finger, a button or a key is down', () => {
    const calm = still();
    calm.press('KeyW', 100);
    calm.press('pointer 1', 100);
    expect(calm.quiet(9000, AFTER_MS)).toBe(false);
    calm.release('KeyW', 9000);
    expect(calm.quiet(20_000, AFTER_MS)).toBe(false);
    calm.releaseAll();
    expect(calm.quiet(23_000, AFTER_MS)).toBe(true);
  });

  it('never on the way, nor while the camera still moves', () => {
    const calm = still();
    calm.self({ moving: true }, 10);
    expect(calm.quiet(9000, AFTER_MS)).toBe(false);
    calm.self({ moving: false }, 9100);
    expect(calm.quiet(12_099, AFTER_MS)).toBe(false);
    expect(calm.quiet(12_100, AFTER_MS)).toBe(true);
    calm.cameraAt([0, 0, 0], 12_200);
    calm.cameraAt([0, 0.0001, 0], 13_000);
    expect(calm.quiet(15_200, AFTER_MS)).toBe(true);
    // A drift too slow for one picture adds up.
    for (let i = 0; i < 30; i++) calm.cameraAt([0, 0.0001 * i, 0], 15_200 + i);
    expect(calm.quiet(15_300, AFTER_MS)).toBe(false);
  });
});

describe('the pace while nothing goes on', () => {
  afterEach(() => {
    setFrameCap(null);
    easeFrames(null);
  });

  it('is the lower one of the settings and the calm', () => {
    easeFrames(30);
    expect([frameCap(), framesEased()]).toEqual([30, true]);
    setFrameCap(30);
    easeFrames(15);
    expect(frameCap()).toBe(15);
    easeFrames(null);
    expect([frameCap(), framesEased()]).toEqual([30, false]);
  });

  it('is full again with the very next call of the screen, wherever between two pictures the touch comes', () => {
    for (const setting of [null, 30]) {
      for (let touch = 0; touch < 4; touch++) {
        setFrameCap(setting);
        easeFrames(15);
        let at = 5000;
        const call = () => isFrameDue((at += 1000 / 60));
        while (!call());
        for (let i = 0; i < touch; i++) call();
        easeFrames(null);
        expect(call()).toBe(true);
        easeFrames(null);
        const next = [call(), call(), call(), call()];
        expect(next).toEqual(
          setting === null ? [true, true, true, true] : [false, true, false, true],
        );
      }
    }
  });
});
