import type { GroundMarkMessage, GroundMarkShape } from '@ronnage/protocol';
import { describe, expect, it, vi } from 'vitest';
import { filledShare, GroundMarks, isArmed, pulseShare, strikesOf } from './ground-marks';

const SELF = 7;
const message = (over: Partial<GroundMarkMessage> = {}): GroundMarkMessage => ({
  id: 1,
  source: 30,
  skillId: 'skill.ground_stomp',
  side: 'mob',
  shape: { kind: 'circle', r: 5 },
  x: 100,
  z: 50,
  heading: 0,
  remainingMs: 2000,
  totalMs: 2000,
  ...over,
});

function setup() {
  const marks = new GroundMarks();
  const ended = vi.fn();
  marks.ended(ended);
  const put = (over: Partial<GroundMarkMessage>, nowMs = 1000, roundTripMs = 0) =>
    marks.put(message(over), nowMs, { roundTripMs, selfId: SELF });
  const ids = (nowMs: number) => marks.all(nowMs).map(({ id }) => id);
  return { marks, ended, put, ids };
}

describe('marks on the ground', () => {
  it('a warning is full one round trip before it lands: then a step comes too late', () => {
    const { marks, put } = setup();
    put({}, 1000, 200);
    const [mark] = marks.all(1000);
    expect(mark).toMatchObject({ kind: 'warning', fullAtMs: 2800, own: false, armedAtMs: null });
    expect([1000, 1900, 2799, 2800, 3200].map((at) => filledShare(mark!, at))).toEqual([
      0,
      0.5,
      expect.closeTo(0.999, 2),
      1,
      1,
    ]);
  });

  it('one that comes into sight half way begins half full', () => {
    const { marks, put } = setup();
    put({ remainingMs: 500 }, 1000, 100);
    const mark = marks.all(1000)[0]!;
    expect(filledShare(mark, 1000)).toBe(0.75);
    expect(filledShare(mark, 1200)).toBeCloseTo(0.875);
    // Less is left than the line takes: full at once, never a division by nothing.
    put({ id: 2, remainingMs: 100 }, 1000, 300);
    expect(filledShare(marks.all(1000)[1]!, 1000)).toBe(1);
  });

  it('is gone when the server says so, and by itself when nobody does', () => {
    const { put, ids, marks, ended } = setup();
    put({});
    put({ id: 2 });
    marks.end({ id: 1, result: 'cancelled' });
    marks.end({ id: 9, result: 'landed' });
    expect(ended).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 1 }), 'cancelled');
    expect(ids(3000)).toEqual([2]);
    // The end may come a tick late.
    expect(ids(3299)).toEqual([2]);
    expect(ids(3300)).toEqual([]);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('the same id is the same mark; what is dropped tells nobody', () => {
    const { put, ids, marks, ended } = setup();
    put({});
    put({ remainingMs: 1500 }, 1500);
    expect(ids(1500)).toEqual([1]);
    const all = marks.all(1500);
    expect(marks.all(1600)).toBe(all);
    marks.clear();
    expect(ids(1600)).toEqual([]);
    expect(ended).not.toHaveBeenCalled();
  });

  it('knows a trap, whose it is, and when it is armed', () => {
    const { marks, put } = setup();
    const trap = { side: 'player', remainingMs: 21_000, totalMs: 21_000, armedInMs: 1000 } as const;
    put({ ...trap, source: SELF });
    put({ ...trap, id: 2, source: 8, armedInMs: 0 });
    const [own, other] = marks.all(1000);
    expect([own!.kind, own!.own, other!.own]).toEqual(['trap', true, false]);
    expect([isArmed(own!, 1999), isArmed(own!, 2000), isArmed(other!, 1000)]).toEqual([
      false,
      true,
      true,
    ]);
    // It hits creatures: nobody has to leave it.
    expect(marks.hostileAt(100, 50, 2500)).toBeNull();
  });

  it('a burning patch lasts as long as it burns', () => {
    const { marks, put } = setup();
    put({ hazard: 'ember', remainingMs: 4000, totalMs: 4000 }, 1000, 300);
    expect(marks.all(1000)[0]).toMatchObject({ kind: 'patch', hazard: 'ember', fullAtMs: 5000 });
    expect(marks.hostileAt(100, 50, 4999)?.id).toBe(1);
  });

  it.each<[GroundMarkShape, [number, number][], [number, number][]]>([
    [{ kind: 'circle', r: 5 }, [[100, 54.9]], [[100, 55.1]]],
    // They look along +X.
    [
      { kind: 'cone', r: 6, deg: 90 },
      [[105, 53]],
      [
        [105, 56],
        [95, 50],
      ],
    ],
    [
      { kind: 'line', len: 14, w: 3 },
      [[113, 51.4]],
      [
        [113, 51.6],
        [99, 50],
      ],
    ],
    [
      { kind: 'ring', inner: 5, r: 12 },
      [[106, 50]],
      [
        [104, 50],
        [113, 50],
      ],
    ],
  ])('who stands in %o as it is drawn', (shape, inside, outside) => {
    const { marks, put } = setup();
    put({ shape, heading: Math.PI / 2 });
    for (const [x, z] of inside) expect(marks.hostileAt(x, z, 1000)?.id).toBe(1);
    for (const [x, z] of outside) expect(marks.hostileAt(x, z, 1000)).toBeNull();
  });
});

describe('a mark that strikes again (R2.2)', () => {
  const pulses = { left: 3, everyMs: 1500, nextInMs: 1200 };
  const choir = { side: 'player' as const, source: SELF, remainingMs: 4200, totalMs: 4500, pulses };

  it('is no warning: it threatens nobody and has its own times', () => {
    const { marks, put } = setup();
    const mark = put({ ...choir }, 1000, 200);
    expect(mark).toMatchObject({ kind: 'pulse', own: true, armedAtMs: null });
    expect(mark.pulse).toEqual({ nextAtMs: 2200, everyMs: 1500, left: 3 });
    expect(marks.warningAt(100, 50, 1000)).toBeNull();
    // The first is heard of once: its strike was the end of the warning before it.
    expect([1000, 2199, 2200, 3699, 3700, 5200, 9000].map((at) => strikesOf(mark, at))).toEqual([
      0, 0, 1, 1, 2, 3, 3,
    ]);
    expect([1450, 2200, 2950, 3700, 6000].map((at) => pulseShare(mark, at))).toEqual([
      0.5, 0, 0.5, 0, 1,
    ]);
  });

  it('every other kind never strikes again', () => {
    const { put } = setup();
    const mark = put({});
    expect([strikesOf(mark, 9000), pulseShare(mark, 9000)]).toEqual([0, 0]);
  });
});
