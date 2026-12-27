import { describe, expect, it } from 'vitest';
import type { TideNow } from '@ronnage/shared';
import { ANSWER_MS, answerAt, eveningBegan, ROW_S, rowAt } from '../../render/lights/moments';
import { FarLamp, looksForLight, SEEN_M, wantedWalk } from './far-lamp';
import { isStringWhole, lightsNow } from './model';

const sea = (phase: TideNow['phase']) => ({ phase }) as TideNow;
const HOME = { x: 0, z: 0 };
const QUAY = { x: 0, z: 350 };
const lamp = () =>
  new FarLamp({ mob: 'mob.landlord', at: HOME, phase: { from: 'flood', to: 'ebb' } });

describe('the lamp of Pan domácí from afar (P3)', () => {
  it('is guessed at his home while the sea stands high, for whoever is far away', () => {
    const far = lamp();
    expect(far.at(sea('ebb'), QUAY)).toBeNull();
    expect(far.at(sea('flood'), QUAY)).toEqual(HOME);
    expect(far.at(sea('flood'), { x: 0, z: SEEN_M - 1 })).toBeNull();
    expect(far.at(null, QUAY)).toBeNull();
  });
  it('whoever saw him beaten sees no lamp and no mark until the next flood', () => {
    const far = lamp();
    far.sees(false);
    expect([far.at(sea('flood'), QUAY), far.isHome(sea('flood'))]).toEqual([null, true]);
    far.loses();
    expect(far.at(sea('flood'), QUAY)).toEqual(HOME);
    far.sees(true);
    far.loses();
    expect([far.at(sea('flood'), QUAY), far.isHome(sea('flood'))]).toEqual([null, false]);
    far.at(sea('ebb'), QUAY);
    expect([far.at(sea('flood'), QUAY), far.isHome(sea('flood'))]).toEqual([HOME, true]);
  });
});

describe('the light that walks while its quest looks for it (P2)', () => {
  const log = (stage: number, counts: Record<string, number>) =>
    ({
      who: () => ({ active: new Map([['quest.light', { stage, counts, points: {} }]]) }),
      task: () => ({
        stages: [[], [{ id: 'b', kind: 'use', object: 'brodec_lookout', count: 3 }]],
      }),
    }) as unknown as Parameters<typeof looksForLight>[0];
  it('walks from the first look to the last one', () => {
    expect([log(0, {}), log(1, { b: 2 }), log(1, { b: 3 })].map(looksForLight)).toEqual([
      false,
      true,
      false,
    ]);
  });
  it('goes as slowly as he does, at every hour of the sea, and is gone for whoever comes near', () => {
    const who = { at: HOME };
    for (let ms = 0; ms < 160_000; ms += 1000) {
      const [a, b] = [wantedWalk(who, QUAY, ms)!, wantedWalk(who, QUAY, ms + 1000)!];
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(2.7);
    }
    expect(wantedWalk(who, { x: 0, z: SEEN_M - 1 }, 0)).toBeNull();
    expect(wantedWalk(who, null, 0)).toBeNull();
  });
});

describe('the string of lights (P5)', () => {
  const string = [1, 2].map((n) => ({ id: `l${n}`, at: { x: n, z: 0 }, quest: `quest.${n}` }));
  it('each one burns for whoever finished its quest', () => {
    const now = (...done: string[]) => lightsNow(string as never, (id) => done.includes(id));
    expect(now('quest.2')).toEqual([
      { id: 'l1', x: 1, z: 0, burns: false },
      { id: 'l2', x: 2, z: 0, burns: true },
    ]);
    expect([isStringWhole(now('quest.2')), isStringWhole(now('quest.1', 'quest.2'))]).toEqual([
      false,
      true,
    ]);
    expect(isStringWhole(lightsNow(undefined, () => true))).toBe(false);
  });
  it('a boat rows out in twenty seconds, its bow ahead', () => {
    const to = { x: 10, z: 0 };
    expect(rowAt(HOME, to, 0)).toMatchObject(HOME);
    expect(rowAt(HOME, to, ROW_S / 2).x).toBeCloseTo(5);
    expect(rowAt(HOME, to, 99)).toMatchObject({ ...to, heading: Math.PI / 2 });
  });
  it('the answer is short, long, short, and then nothing', () => {
    const lit: number[] = [];
    for (let ms = 0; ms <= ANSWER_MS; ms += 10) if (answerAt(ms)! > 0.5) lit.push(ms);
    const flashes = lit.filter((ms, i) => ms - (lit[i - 1] ?? -99) > 10).length;
    expect(flashes).toBe(3);
    expect(answerAt(ANSWER_MS + 1)).toBeNull();
    expect(answerAt(-1)).toBeNull();
  });
  it('the evening begins once', () => {
    expect(eveningBegan(null, 1)).toBe(false);
    expect(eveningBegan(0.4, 0.6)).toBe(true);
    expect(eveningBegan(0.6, 0.7)).toBe(false);
    expect(eveningBegan(0.7, 0.3)).toBe(false);
  });
});
