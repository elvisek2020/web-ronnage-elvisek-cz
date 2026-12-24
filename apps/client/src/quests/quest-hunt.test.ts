import type { QuestCatalog } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  huntPlaces,
  minimapAreas,
  questGoals,
  rareSightings,
  trackedPlaces,
} from '../ui/nav/quest-map';
import { circleMarks } from '../ui/nav/marks';
import { CLOSED, entry, logOf, TEST_QUESTS, testStore } from './quest-fixture';

const STAG = 'mob.stag';
const GROUND = { shape: 'circle', zone: 'zone.test', x: 80, z: 40, radius: 20 } as const;
/** `quest.later` hunts the stag, which comes after at most 16 creatures of its ground. */
const HUNT: QuestCatalog = {
  ...TEST_QUESTS,
  quests: TEST_QUESTS.quests.map((quest) =>
    quest.id === 'quest.later'
      ? {
          ...quest,
          stages: [{ objectives: [{ id: 'a', kind: 'kill' as const, mobs: [STAG], count: 1 }] }],
        }
      : quest,
  ),
  hints: { ...TEST_QUESTS.hints, 'quest.later': { a: [GROUND] } },
  hunts: { 'quest.later': { a: { mobId: STAG, after: 16 } } },
};
const at = { x: 0, z: 0 };
const hunting = (hunt = {}) => logOf({ active: [entry('quest.later', { hunt })] });
const open = () => {
  const { store } = testStore({ level: 5, catalog: HUNT });
  store.applyLog(hunting({ a: 7 }));
  return store;
};

describe('rare hunts (M4.18)', () => {
  it('the goal says how many creatures are left, then that it is here', () => {
    const store = open();
    expect(store.goals('quest.later')[0]?.hunt).toEqual({ kills: 7, after: 16, here: false });
    expect(store.goals('quest.wolves')[1]?.hunt).toBeUndefined();
    store.applyUpdate({
      change: 'progress',
      questId: 'quest.later',
      entry: entry('quest.later', { hunt: { a: 99 } }),
    });
    expect(store.goals('quest.later')[0]?.hunt?.kills).toBe(16);
    store.applySighting({ mobId: STAG, entity: 5, at: { x: 90, z: 50 } });
    expect(store.goals('quest.later')[0]?.hunt?.here).toBe(true);
    const done = entry('quest.later', { counts: { a: 1 } });
    store.applyUpdate({ change: 'progress', questId: 'quest.later', entry: done });
    expect(store.goals('quest.later')[0]).toMatchObject({ done: true });
    expect(store.hunts()).toEqual([]);
  });

  it('says that it was called only when the server says so, until it stands there', () => {
    const store = open();
    const hunt = () => store.goals('quest.later')[0]?.hunt;
    const update = (kills: number, coming?: true) => {
      const next = { ...entry('quest.later', { hunt: { a: kills } }), ...(coming && { coming }) };
      store.applyUpdate({ change: 'progress', questId: 'quest.later', entry: next });
      return hunt();
    };
    expect(update(15)).toEqual({ kills: 15, after: 16, here: false });
    // Full without a call: another strong creature stands there, one more kill is needed.
    expect(update(16)).toEqual({ kills: 16, after: 16, here: false });
    expect(update(16, true)).toEqual({ kills: 16, after: 16, here: false, coming: true });
    store.applySighting({ mobId: STAG, entity: 5, at: { x: 90, z: 50 } });
    expect(hunt()).toEqual({ kills: 16, after: 16, here: true });
    store.applySighting({ mobId: STAG, entity: 5, at: null });
    expect(update(8)).toEqual({ kills: 8, after: 16, here: false });
    // A page that comes back in these few seconds hears it with the log.
    const back = { ...entry('quest.later', { hunt: { a: 16 } }), coming: true as const };
    store.applyLog(logOf({ active: [back] }));
    expect(hunt()?.coming).toBe(true);
  });

  it('announces one creature once and points at it instead of its ground', () => {
    const store = open();
    expect(store.targetOf('quest.later', at)).toMatchObject({ x: 80, z: 40, area: GROUND_AREA });
    expect(store.applySighting({ mobId: STAG, entity: 5, at: { x: 90, z: 50 } })).toBe(true);
    expect(store.applySighting({ mobId: STAG, entity: 5, at: { x: 99, z: 50 } })).toBe(false);
    expect(store.targetOf('quest.later', at)).toMatchObject({
      x: 99,
      z: 50,
      area: null,
      rare: true,
      label: 'mob.stag.name',
    });
    // Another one died meanwhile; the end of this one brings the ground back.
    store.applySighting({ mobId: STAG, entity: 4, at: null });
    expect(store.targetOf('quest.later', at)?.rare).toBe(true);
    store.applySighting({ mobId: STAG, entity: 5, at: null });
    expect(store.targetOf('quest.later', at)?.rare).toBeUndefined();
  });

  it('two hunts at once: each creature is announced once, however often it is told', () => {
    const store = open();
    const tell = (mobId: string, entity: number, x: number | null) =>
      store.applySighting({ mobId, entity, at: x === null ? null : { x, z: 50 } });
    const lady = 'mob.reed_lady';
    const news = [tell(STAG, 5, 90), tell(lady, 6, 10), tell(STAG, 5, 99), tell(lady, 6, 20)];
    store.applyLog(hunting({ a: 7 }));
    news.push(tell(STAG, 5, 99), tell(lady, 6, 20));
    expect(news).toEqual([true, true, false, false, false, false]);
    // The next one of the kind is news again.
    expect([tell(STAG, 5, null), tell(STAG, 9, 90)]).toEqual([false, true]);
  });

  it('follows the drawn creature while it is in sight, and forgets it with a new log', () => {
    const { store } = testStore({ level: 5, catalog: HUNT });
    store.applyLog(hunting());
    store.applySighting({ mobId: STAG, entity: 5, at: { x: 90, z: 50 } });
    expect(rareSightings(store)).toMatchObject([{ mobId: STAG, at: { x: 90, z: 50 } }]);
    store.applyLog(CLOSED);
    expect(rareSightings(store)).toEqual([]);
    store.applyLog(hunting());
    expect(rareSightings(store)).toEqual([]);
  });

  it('marks the ground on the maps, tracked or not', () => {
    const store = open();
    expect(trackedPlaces(store)).toMatchObject([{ questId: 'quest.later', number: 1 }]);
    expect(huntPlaces(store)).toEqual([]);
    expect(minimapAreas(store, questGoals(store, at))).toMatchObject([{ x: 80, radius: 20 }]);
    store.setTracked('quest.later', false);
    expect(huntPlaces(store)).toMatchObject([{ questId: 'quest.later', number: 0, hint: GROUND }]);
    expect(minimapAreas(store, { first: null, next: null })).toEqual([GROUND]);
    // The creature is here: the arrow points at it, the ground stays.
    store.setTracked('quest.later', true);
    store.applySighting({ mobId: STAG, entity: 5, at: { x: 90, z: 50 } });
    const goals = questGoals(store, at);
    expect(goals.next).toMatchObject({ rare: true, x: 90 });
    expect(minimapAreas(store, goals)).toEqual([GROUND]);
  });

  it('is a star on the minimap, on the rim with its distance when it is far', () => {
    const store = open();
    store.applySighting({ mobId: STAG, entity: 5, at: { x: 300, z: 0 } });
    const view = { centerX: 0, centerZ: 0, bearing: 0, radiusM: 40, radiusPx: 90 };
    const marks = circleMarks(view, [], {
      selfLevel: 5,
      conBands: null,
      targetId: null,
      town: null,
      goal: questGoals(store, at).next,
      rares: rareSightings(store),
    });
    expect(marks).toMatchObject([
      { key: 'rare:mob.stag', shape: 'rare', clamped: true, distanceM: 300 },
    ]);
  });
});

const GROUND_AREA = { shape: 'circle', radius: 20 };
