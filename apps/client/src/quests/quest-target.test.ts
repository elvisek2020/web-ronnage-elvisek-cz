import { describe, expect, it } from 'vitest';
import type {
  NpcGuide,
  NpcGuideEntry,
  QuestCatalog,
  QuestObjective,
} from '@ronnage/content-schema';
import { InventoryModel } from '../inventory/inventory-model';
import { followStories } from '../npc/presence';
import { trackedPlaces } from '../ui/nav/quest-map';
import { TEST_WORLD_GUIDE } from '../world-guide';
import { entry, logOf, spell, TEST_NPCS, TEST_QUESTS, testStore, testWords } from './quest-fixture';
import { QuestLogStore } from './quest-store';
import {
  directionTo,
  distanceText,
  isHere,
  metresTo,
  shownMetres,
  withEvents,
  withTide,
  withWalkers,
} from './quest-target';
import { QuestWords } from './quest-text';
import { QuestTracking } from './quest-tracking';

const at = (x: number, z: number) => ({ x, z });

describe('where a quest goes on (M6.1)', () => {
  const open = (stage: number, counts = {}, points = {}) => {
    const { store } = testStore();
    store.applyLog(logOf({ active: [entry('quest.wolves', { stage, counts, points })] }));
    return store;
  };

  it('points at the first open goal, then at the person who takes the quest', () => {
    const visit = open(0).targetOf('quest.wolves', at(0, 0));
    expect(visit).toMatchObject({
      x: 70,
      z: 30,
      area: { shape: 'rect' },
      label: 'area.test.meadow',
    });
    const kill = open(1).targetOf('quest.wolves', at(0, 0));
    expect(kill).toMatchObject({ x: 80, z: 40, area: { shape: 'circle', radius: 10 } });
    const done = open(1, { b: 3, c: 2 }).targetOf('quest.wolves', at(0, 0));
    expect(done).toMatchObject({ x: 38, z: 20, area: null, label: 'npc.guard.name', ready: true });
  });

  it('takes the nearest point of an object that is not used yet', () => {
    const store = open(1, { b: 3, c: 1 }, { c: [1] });
    expect(store.targetOf('quest.wolves', at(72, 10))).toMatchObject({ x: 60, z: 10 });
    expect(store.targetOf('quest.wolves', at(84, 10))).toMatchObject({ x: 90, z: 10 });
  });

  it('has none for goals without a place and for quests that do not run', () => {
    const { store } = testStore();
    store.applyLog(logOf({ active: [entry('quest.caps')] }));
    expect(store.targetOf('quest.caps', at(0, 0))).toBeNull();
    expect(store.targetOf('quest.hello', at(0, 0))).toBeNull();
  });

  it('for a thing only contracts give, names and shows the person who has them', () => {
    const [caps, board] = [TEST_QUESTS.quests[3]!, TEST_QUESTS.boards[0]!];
    const [first, ...others] = board.contracts;
    const items = [{ item: 'item.test_draught' as const, qty: 2 }];
    const catalog: QuestCatalog = {
      ...TEST_QUESTS,
      boards: [
        {
          ...board,
          contracts: [{ ...first!, rewards: { ...first!.rewards, items } }, ...others],
        },
      ],
      hints: {
        ...TEST_QUESTS.hints,
        [caps.id]: { a: [{ shape: 'point', zone: 'zone.test', x: 20, z: 20 }] },
      },
    };
    const { store, carry } = testStore({ catalog });
    store.applyLog(logOf({ active: [entry(caps.id)] }));
    const goal = store.targetOf(caps.id, at(0, 0));
    expect(goal).toMatchObject({ x: 20, z: 20, label: 'npc.reeve.name', ready: false });
    carry('item.test_draught', 3);
    // Enough of them: the way back is the way to the one who wants them.
    expect(store.targetOf(caps.id, at(0, 0))).toMatchObject({ x: 10, z: 10, ready: true });
  });

  it('measures to the edge of an area', () => {
    const circle = { ...at(80, 40), area: { shape: 'circle', radius: 10 } } as const;
    expect(metresTo(circle, at(80, 60))).toBe(10);
    expect(metresTo(circle, at(82, 41))).toBe(0);
    const rect = { shape: 'rect', x: 40, z: 0, width: 60, depth: 60 } as const;
    expect(metresTo({ ...at(70, 30), area: rect }, at(30, 30))).toBe(10);
    expect([3.4, 104, 107.6].map(shownMetres)).toEqual([3, 105, 110]);
  });

  it('says „jsi na místě“ exactly where the maps stop pointing', () => {
    expect([0, 3.4, 3.6, 126].map(isHere)).toEqual([true, true, false, false]);
    expect([3.4, 3.6, 126].map((metres) => distanceText(metres, spell))).toEqual([
      'ui.quests.here',
      'ui.quests.distance(4)',
      'ui.quests.distance(125)',
    ]);
  });

  it('names eight directions, north is −z', () => {
    const from = at(0, 0);
    const names = [
      [0, -9],
      [9, -9],
      [9, 0],
      [9, 9],
      [0, 9],
      [-9, 9],
      [-9, 0],
      [-9, -9],
    ].map(([x = 0, z = 0]) => directionTo(at(x, z), from));
    expect(names).toEqual([
      'north',
      'north_east',
      'east',
      'south_east',
      'south',
      'south_west',
      'west',
      'north_west',
    ]);
  });
});

describe('people who walk (M6.5)', () => {
  /** The herbalist is on the road; `quest.hello` begins at the reeve and wants a talk with her. */
  const setup = () => {
    let place = { x: 10, z: 10 };
    const people = TEST_NPCS.zones['zone.test']!.map((person) =>
      person.id === 'npc.herbalist'
        ? ({ ...person, walk: { nameKey: 'route.herbalist' } } as unknown as NpcGuideEntry)
        : person,
    );
    const words = new QuestWords({
      ...{ t: spell, items: null, world: TEST_WORLD_GUIDE, zoneId: () => 'zone.test' },
      npcs: { zones: { 'zone.test': people } } as unknown as NpcGuide,
      personAt: (npcId) =>
        npcId === 'npc.herbalist' ? { ...place, heading: 0, moving: true, to: 'inn' } : null,
    });
    const store = new QuestLogStore({
      ...{ words, classId: 'class.warden', bag: new InventoryModel(), level: 3 },
      ...{ tracking: new QuestTracking(null, 'test'), now: () => 0 },
    });
    const npc = 'npc.herbalist';
    const catalog: QuestCatalog = {
      ...TEST_QUESTS,
      quests: TEST_QUESTS.quests.map((quest) =>
        quest.id === 'quest.hello' ? { ...quest, giver: npc } : quest,
      ),
      hints: {
        ...TEST_QUESTS.hints,
        'quest.hello': { a: [{ shape: 'point', zone: 'zone.test', x: 10, z: 10, npc }] },
      },
    };
    store.setCatalog(catalog);
    return { store, words, move: (x: number, z: number) => (place = { x, z }) };
  };

  it('the goal goes with them, also without a new log: tracker, compass and maps', () => {
    const { store, move } = setup();
    store.applyLog(logOf({ active: [entry('quest.hello')] }));
    const leads = store.leads();
    const places = trackedPlaces(store);
    const goal = () => leads[0]!.target(at(0, 0));
    expect(goal()).toMatchObject({
      x: 10,
      z: 10,
      label: 'npc.herbalist.name',
      npc: 'npc.herbalist',
    });
    move(33, 44);
    expect(goal()).toMatchObject({ x: 33, z: 44 });
    expect(store.leads()).toBe(leads);
    expect(places[0]!.hint).toMatchObject({ x: 33, z: 44 });
  });

  it('the next step of the story leads to a giver who is on the road', () => {
    const { store, move } = setup();
    store.applyLog(logOf());
    const [lead] = store.leads();
    expect(lead).toMatchObject({ questId: 'quest.hello', kind: 'main' });
    move(50, 5);
    expect(lead!.target(at(0, 0))).toMatchObject({ x: 50, z: 5, npc: 'npc.herbalist' });
  });

  it('somebody who stands elsewhere after a later quest is not looked for there before it (P4)', () => {
    const npc = 'npc.herbalist';
    const row = TEST_NPCS.zones['zone.test']!.find(({ id }) => id === npc)!;
    const people = [
      ...TEST_NPCS.zones['zone.test']!.filter(({ id }) => id !== npc),
      { ...row, x: 338, z: 1948, when: { quest_open: 'quest.word' } },
      { ...row, x: 571, z: 1402, when: { quest_done: 'quest.row' } },
    ];
    const done = new Set<string>();
    const stop = followStories(people, { isDone: (id) => done.has(id) });
    const words = new QuestWords({
      ...{ t: spell, items: null, world: TEST_WORLD_GUIDE, zoneId: () => 'zone.test' },
      npcs: { zones: { 'zone.test': people } } as unknown as NpcGuide,
    });
    const hint = { shape: 'point' as const, zone: 'zone.test', x: 338, z: 1948, npc };
    const catalog = { ...TEST_QUESTS, hints: { 'quest.hello': { a: [hint] } } };
    const [shown] = withWalkers(catalog, words).hints['quest.hello']!.a!;
    expect(shown).toMatchObject({ x: 338, z: 1948 });
    // Nowhere for a while: where he was.
    done.add('quest.word');
    expect(shown).toMatchObject({ x: 338, z: 1948 });
    done.add('quest.row');
    expect(shown).toMatchObject({ x: 571, z: 1402 });
    stop();
  });

  it('words name the road, not the village somebody passes just now', () => {
    const { words } = setup();
    expect(words.personAtPlace('npc.herbalist')).toBe(
      'ui.quests.offered_by(npc.herbalist.name,route.herbalist)',
    );
    expect(testWords().walks('npc.herbalist')).toBe(false);
    expect(testWords().personAtPlace('npc.herbalist')).not.toContain('route.');
  });

  it('a catalog without them stays the very same object', () => {
    expect(withWalkers(TEST_QUESTS, testWords())).toBe(TEST_QUESTS);
  });
});

describe('a goal that asks for an event (R2.3)', () => {
  const goal = (step?: string): QuestObjective => ({
    ...{ id: 'a', kind: 'event' as const, event: 'event.fire' as const, outcome: 'any' as const },
    ...(step === undefined ? {} : { step }),
  });
  const withGoal = (step?: string): QuestCatalog => ({
    ...TEST_QUESTS,
    quests: TEST_QUESTS.quests.map((quest) =>
      quest.id === 'quest.hello' ? { ...quest, stages: [{ objectives: [goal(step)] }] } : quest,
    ),
    hints: {
      ...TEST_QUESTS.hints,
      'quest.hello': { a: [{ shape: 'circle', zone: 'zone.test', x: 10, z: 20, radius: 5 }] },
    },
  });
  let running: { x: number; z: number; radius: number } | null = null;
  const hintOf = (catalog: QuestCatalog) =>
    withEvents(catalog, (id) => (id === 'event.fire' ? running : null)).hints['quest.hello']
      ?.a?.[0];

  it('points at the step that runs, at the first one while nothing goes on', () => {
    running = null;
    const hint = hintOf(withGoal());
    expect(hint).toMatchObject({ x: 10, z: 20, radius: 5 });
    running = { x: 100, z: 200, radius: 12 };
    // The same hint as before: tracker and maps need not hear of it.
    expect(hint).toMatchObject({ x: 100, z: 200, radius: 12 });
  });

  it('one that wants a certain step keeps its place, other catalogs are not touched', () => {
    running = { x: 100, z: 200, radius: 12 };
    expect(hintOf(withGoal('smoke'))).toMatchObject({ x: 10, z: 20 });
    expect(withEvents(TEST_QUESTS, () => running)).toBe(TEST_QUESTS);
  });
});

describe('places the sea opens (P3, `under_water`)', () => {
  const [shard] = TEST_QUESTS.objects;
  const catalog: QuestCatalog = { ...TEST_QUESTS, objects: [{ ...shard!, under_water: true }] };
  const running = entry('quest.wolves', { stage: 1, counts: { b: 3, c: 0 }, points: { c: [1] } });
  /** The sea stands over everything west of `x`. */
  const shore = () => {
    const { store } = testStore({ catalog });
    const sea = { x: 0 };
    store.applyLog(logOf({ active: [running] }));
    store.setSea(({ x }) => x < sea.x);
    let told = 0;
    store.subscribe(() => told++);
    const goal = () => store.goals('quest.wolves', false).find(({ id }) => id === 'c');
    const points = () => store.openObjects().flatMap((one) => one.points.map(({ x }) => x));
    const marked = () => trackedPlaces(store).map(({ hint }) => (hint as { x: number }).x);
    return { store, sea, goal, points, marked, told: () => told };
  };

  it('are in the world, on the maps and in the tracker only while the tide stands over them', () => {
    const { store, sea, goal, points, marked, told } = shore();
    expect(points()).toEqual([]);
    expect(marked()).toEqual([]);
    expect(store.targetOf('quest.wolves', at(0, 0))).toBeNull();
    expect(goal()).toMatchObject({ done: false, opensWithFlood: true });

    sea.x = 80;
    store.lookAtSea();
    store.lookAtSea();
    // The one at 70 is used already.
    expect(told()).toBe(1);
    expect(points()).toEqual([60]);
    expect(marked()).toEqual([60]);
    expect(store.targetOf('quest.wolves', at(100, 10))).toMatchObject({ x: 60, z: 10 });
    expect(goal()).not.toHaveProperty('opensWithFlood');

    sea.x = 100;
    store.lookAtSea();
    expect(store.targetOf('quest.wolves', at(100, 10))).toMatchObject({ x: 90, z: 10 });
    sea.x = 0;
    store.lookAtSea();
    expect(told()).toBe(3);
    expect(points()).toEqual([]);
  });

  it('nobody hears of the sea while no running quest wants such a place', () => {
    const { store } = testStore({ catalog });
    store.applyLog(logOf({ active: [entry('quest.caps')] }));
    let told = 0;
    store.subscribe(() => told++);
    store.setSea(() => true);
    store.lookAtSea();
    expect(told).toBe(0);
  });

  it('a catalog without such a thing stays the same', () => {
    expect(withTide(TEST_QUESTS, () => false)).toBe(TEST_QUESTS);
  });
});
