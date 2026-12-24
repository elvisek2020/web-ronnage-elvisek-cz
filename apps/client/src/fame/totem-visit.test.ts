/** ADR 0065: the totems of the hall of fame: when the key and a click open the window, the walk and leaving. */
import type { CollisionGrid } from '@ronnage/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { npcIndexOfPickId } from '../npc/contracts';
import { questObjectOfPickId } from '../quests/contracts';
import { BESIDE_M, besideTotem, readingEnds, TOTEM_RANGES, TotemVisit } from './totem-visit';
import { nearestTotem, totemOfPickId, totemPickId, totemsOf } from './totems';

const TOTEMS = [
  { index: 0, x: 74, z: 143 },
  { index: 1, x: 397, z: 401 },
];
const [HERE, THERE] = TOTEMS as [(typeof TOTEMS)[0], (typeof TOTEMS)[0]];

beforeEach(() => void vi.useFakeTimers({ toFake: ['performance'] }));
afterEach(() => void vi.useRealTimers());

function setup() {
  const at = { x: 60, z: 140 };
  const state = {
    self: at as { x: number; z: number } | null,
    keyFree: true,
    fighting: false,
    taken: false,
    object: null as { x: number; z: number } | null,
    drop: false,
    seated: false,
    open: false,
  };
  const moves: { x: number; z: number }[] = [];
  const opened: [number, boolean][] = [];
  const visit = new TotemVisit({
    ranges: TOTEM_RANGES,
    totems: () => TOTEMS,
    self: () => state.self,
    grid: () => null,
    keyFree: () => state.keyFree,
    fighting: () => state.fighting,
    taken: () => state.taken,
    objectInSight: () => state.object,
    dropNear: () => state.drop,
    moveTo(x, z) {
      // Like the app: every walk is an own intent and forgets the one before.
      visit.cancelIntent();
      if (state.seated) return false;
      moves.push({ x, z });
      return true;
    },
    open(totem, walked) {
      opened.push([totem.index, walked]);
      state.open = true;
    },
    isOpen: () => state.open,
    close: () => (state.open = false),
  });
  const stand = (x: number, z: number) => {
    state.self = { x, z };
    vi.advanceTimersByTime(1000);
    visit.update();
  };
  return { visit, state, moves, opened, stand };
}

describe('totems of the map', () => {
  it('are its props in order, with pick ids of their own', () => {
    const prop = { rot: 0, scale: 1 };
    expect(
      totemsOf([
        { ...prop, model: 'well', x: 1, z: 1 },
        { ...prop, model: 'fame_totem', x: 74, z: 143 },
        { ...prop, model: 'fame_totem', x: 397, z: 401 },
      ]),
    ).toEqual(TOTEMS);
    for (const { index } of TOTEMS) {
      const id = totemPickId(index);
      expect(totemOfPickId(id)).toBe(index);
      expect(questObjectOfPickId(id)).toBeNull();
      expect(npcIndexOfPickId(id)).toBeNull();
    }
    // Entities, the labels of the waystones, quest objects and people.
    for (const id of [7, -1, -15, -500, -902, -1000]) expect(totemOfPickId(id), `${id}`).toBeNull();
  });

  it('knows the nearest one within a radius', () => {
    expect(nearestTotem(TOTEMS, { x: 70, z: 143 }, 5)).toBe(HERE);
    expect(nearestTotem(TOTEMS, { x: 60, z: 143 }, 5)).toBeNull();
  });
});

describe('TotemVisit', () => {
  it('opens at once within reach', () => {
    const { visit, state, moves, opened } = setup();
    state.self = { x: 72, z: 142 };
    visit.interact(HERE);
    expect(moves).toEqual([]);
    expect(opened).toEqual([[0, false]]);
    // Asked again while it is open: nothing.
    vi.advanceTimersByTime(1000);
    visit.interact(HERE);
    expect(opened).toHaveLength(1);
  });

  it('walks up beside it from farther and opens on arrival', () => {
    const { visit, moves, opened, stand } = setup();
    visit.interact(HERE);
    expect(moves).toHaveLength(1);
    const [to] = moves as [{ x: number; z: number }];
    expect(Math.hypot(to.x - HERE.x, to.z - HERE.z)).toBeCloseTo(BESIDE_M);
    expect(to.x).toBeLessThan(HERE.x); // on the side it comes from
    stand(68, 141);
    expect(opened).toEqual([]);
    stand(72.6, 142.6);
    expect(opened).toEqual([[0, true]]);
  });

  it('any other intent forgets the walk; seated nobody walks', () => {
    const { visit, state, moves, opened, stand } = setup();
    visit.interact(HERE);
    visit.cancelIntent();
    stand(73, 142);
    expect(opened).toEqual([]);
    state.self = { x: 60, z: 140 };
    state.seated = true;
    visit.interact(HERE);
    expect(moves).toHaveLength(1);
    stand(73, 142);
    expect(opened).toEqual([]);
  });

  it('closes when the character walks away, not before', () => {
    const { visit, state, stand } = setup();
    state.self = { x: 72, z: 142 };
    visit.interact(HERE);
    stand(HERE.x - TOTEM_RANGES.leaveRangeM + 0.1, HERE.z);
    expect(state.open).toBe(true);
    stand(HERE.x - TOTEM_RANGES.leaveRangeM - 0.1, HERE.z);
    expect(state.open).toBe(false);
  });

  it('gives the key to drops, windows, quest objects and people first', () => {
    const { visit, state } = setup();
    state.self = { x: 70, z: 143 };
    expect(visit.atHand()).toBe(HERE);
    state.keyFree = false;
    expect(visit.atHand()).toBeNull();
    state.keyFree = true;
    state.taken = true;
    expect(visit.atHand()).toBeNull();
    state.taken = false;
    state.fighting = true;
    expect(visit.atHand()).toBeNull();
    state.fighting = false;
    // An object whose label shows: the nearer of the two.
    state.object = { x: 68, z: 143 };
    expect(visit.atHand()).toBeNull();
    state.object = { x: 60, z: 143 };
    expect(visit.atHand()).toBe(HERE);
    state.self = { x: 60, z: 143 };
    expect(visit.atHand()).toBeNull();
    state.self = null;
    expect(visit.atHand()).toBeNull();
  });
});

describe('the key in a fight', () => {
  it('says why nothing opens at the totem, and only there', () => {
    const { visit, state } = setup();
    state.self = { x: 72, z: 143 };
    expect(visit.refusedInFight()).toBe(false);
    state.fighting = true;
    expect(visit.refusedInFight()).toBe(true);
    // With something to pick up, use or say the key keeps its meaning.
    for (const key of ['drop', 'taken'] as const) {
      state[key] = true;
      expect(visit.refusedInFight(), key).toBe(false);
      state[key] = false;
    }
    state.object = { x: 65, z: 143 };
    expect(visit.refusedInFight()).toBe(false);
    state.object = null;
    state.keyFree = false;
    expect(visit.refusedInFight()).toBe(false);
    state.keyFree = true;
    state.self = { x: 70, z: 143 };
    expect(visit.refusedInFight()).toBe(false);
  });
});

describe('readingEnds', () => {
  const [ME, WOLF, FRIEND] = [7, 20, 8];
  const ends = (event: Partial<Parameters<typeof readingEnds>[0][number]>, unhurt = false) =>
    readingEnds([{ src: WOLF, dst: ME, ...event }], ME, unhurt);

  it('a blow on the character ends it, a miss too', () => {
    // A miss is an event like a hit, without damage.
    expect(ends({})).toBe('attacked');
    expect(ends({ periodic: true })).toBe('attacked');
    expect(ends({ src: 0 })).toBe('attacked');
  });

  it('healing does not, nor the blows of others', () => {
    expect(ends({ heal: true })).toBeNull();
    expect(ends({ src: FRIEND, heal: true, periodic: true })).toBeNull();
    expect(ends({ src: ME, dst: FRIEND, heal: true })).toBeNull();
    expect(ends({ src: FRIEND, dst: WOLF })).toBeNull();
    expect(readingEnds([], ME, false)).toBeNull();
    expect(readingEnds([{ src: WOLF, dst: ME }], null, false)).toBeNull();
  });

  it('an own blow ends it without a word, a tick of an older spell does not', () => {
    expect(ends({ src: ME, dst: WOLF })).toBe('action');
    expect(ends({ src: ME, dst: WOLF, periodic: true })).toBeNull();
    // Struck in the same tick: that is what the player reads.
    const both = [
      { src: ME, dst: WOLF },
      { src: WOLF, dst: ME },
    ];
    expect(readingEnds(both, ME, false)).toBe('attacked');
  });

  it('whoever cannot be hurt reads on, but not through an own blow', () => {
    expect(ends({}, true)).toBeNull();
    expect(ends({ src: ME, dst: WOLF }, true)).toBe('action');
  });
});

describe('besideTotem', () => {
  it('stands on open ground, on another side when its own is closed', () => {
    const [cols, rows] = [60, 60];
    const blocked = new Uint8Array(cols * rows);
    const grid = { cols, rows, cellSize: 0.5, blocked } as unknown as CollisionGrid;
    const totem = { ...THERE, x: 15, z: 15 };
    const from = { x: 5, z: 15 };
    expect(besideTotem(totem, from, grid)).toEqual({ x: 15 - BESIDE_M, z: 15 });
    // A wall on the western side.
    for (let row = 0; row < rows; row++)
      for (let col = 0; col < 28; col++) blocked[row * cols + col] = 1;
    const to = besideTotem(totem, from, grid);
    expect(blocked[Math.floor(to.z * 2) * cols + Math.floor(to.x * 2)]).toBe(0);
    expect(Math.hypot(to.x - totem.x, to.z - totem.z)).toBeLessThan(TOTEM_RANGES.talkRangeM - 0.6);
  });
});
