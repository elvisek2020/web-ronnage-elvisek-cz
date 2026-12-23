import { describe, expect, it } from 'vitest';
import { CLOSED, entry, logOf, testStore } from '../../quests/quest-fixture';
import { thumbnailSize } from '../atlas/atlas-thumbnail';
import { peopleMarks, questGoals, trackedPlaces, trackedQuests } from './quest-map';

const PEOPLE = ['npc.reeve', 'npc.guard', 'npc.herbalist'];
const wolves = entry('quest.wolves', { stage: 1, counts: { b: 0, c: 1 }, points: { c: [1] } });

describe('quests on the maps (M6.1)', () => {
  it('shows nothing before the log is there and while it is closed', () => {
    const { store } = testStore();
    expect(trackedPlaces(store)).toEqual([]);
    expect(questGoals(store, { x: 0, z: 0 })).toEqual({ first: null, next: null });
    store.applyLog(logOf({ active: [wolves] }));
    store.applyLog(CLOSED);
    expect(trackedPlaces(store)).toEqual([]);
  });

  it('marks people, easy quests only when asked for', () => {
    const { store } = testStore({ level: 10 });
    store.applyLog(logOf({ done: ['quest.hello', 'quest.wolves', 'quest.beyond'] }));
    expect(peopleMarks(store, PEOPLE).get('npc.herbalist')).toBeUndefined();
    expect(peopleMarks(store, PEOPLE, true).get('npc.herbalist')).toBe('side');
  });

  it('draws every open place of a tracked quest, used points no more', () => {
    const { store } = testStore();
    store.applyLog(logOf({ active: [wolves], done: ['quest.hello'] }));
    const places = trackedPlaces(store);
    expect(
      places.map(({ number, nameKey, hint }) => [number, nameKey, hint.shape, hint.x]),
    ).toEqual([
      [1, 'quest.wolves.name', 'circle', 80],
      [1, 'quest.wolves.name', 'point', 60],
      [1, 'quest.wolves.name', 'point', 90],
    ]);
  });

  it('the goal carries the drawing of its quest and the metres to the edge', () => {
    const { store } = testStore();
    store.applyLog(logOf({ active: [wolves], done: ['quest.hello'] }));
    expect(questGoals(store, { x: 80, z: 0 }).next).toMatchObject({
      kind: 'main_run',
      metres: 30,
    });
    const hello = logOf({ active: [entry('quest.hello', { counts: { a: 1 } })] });
    store.applyLog(hello);
    store.tracking.add('quest.hello');
    store.applyLog(hello);
    expect(questGoals(store, { x: 38, z: 30 }).next).toMatchObject({ kind: 'ready', metres: 10 });
    expect(trackedPlaces(store)).toEqual([]);
  });

  it('points past the first quest when the character stands there, and nowhere when all are here', () => {
    const { store, carry } = testStore();
    // The caps can be handed in at (10, 10), the wolves go on elsewhere.
    carry('item.test_draught', 3);
    store.applyLog(logOf({ active: [entry('quest.caps'), wolves], done: ['quest.hello'] }));
    const { first, next } = questGoals(store, { x: 11, z: 11 });
    expect(first).toMatchObject({ questId: 'quest.caps', kind: 'ready' });
    expect(next).toMatchObject({ questId: 'quest.wolves', kind: 'main_run' });
    store.setTracked('quest.wolves', false);
    expect(questGoals(store, { x: 11, z: 11 }).next).toBeNull();
  });

  it('leads a new character to whoever has the first quest of the story', () => {
    const { store } = testStore({ level: 1 });
    store.applyLog(logOf());
    expect(questGoals(store, { x: 20, z: 32 }).next).toMatchObject({
      questId: 'quest.hello',
      kind: 'main',
      metres: 12,
    });
    // Waiting for a level: nothing to point at.
    store.applyLog(logOf({ done: ['quest.hello', 'quest.wolves'] }));
    expect(store.leads()).toEqual([]);
    expect(questGoals(store, { x: 20, z: 32 }).next).toBeNull();
  });

  it('leaves the drawing of the trade alone when a quest comes only later', () => {
    const { store } = testStore({ level: 2 });
    store.applyLog(logOf({ active: [entry('quest.hello')], done: ['quest.caps'] }));
    expect(store.markOf('npc.herbalist')?.kind).toBe('main_run');
    store.applyLog(logOf({ done: ['quest.hello', 'quest.caps'] }));
    expect(store.markOf('npc.herbalist')?.kind).toBe('soon');
    expect(peopleMarks(store, PEOPLE).has('npc.herbalist')).toBe(false);
  });

  it('lists the tracked quests with the numbers of the map', () => {
    const { store } = testStore();
    store.applyLog(logOf({ active: [entry('quest.caps'), wolves], done: ['quest.hello'] }));
    const list = trackedQuests(store);
    // The story stands before the side quest.
    expect(list.map(({ number, questId, kind }) => [number, questId, kind])).toEqual([
      [1, 'quest.wolves', 'main_run'],
      [2, 'quest.caps', 'active'],
    ]);
    expect(list[0]?.target({ x: 80, z: 0 })).toMatchObject({
      goal: 'ui.quests.kill(mob.wolf.name)',
    });
    store.applyLog(CLOSED);
    expect(trackedQuests(store)).toEqual([]);
  });

  it('the small picture keeps the shape of the zone and never grows', () => {
    expect(thumbnailSize(4096, 2048)).toEqual({ width: 1536, height: 768 });
    expect(thumbnailSize(300, 200)).toEqual({ width: 300, height: 200 });
  });
});
