import { describe, expect, it } from 'vitest';
import { TEST_WORLD_GUIDE } from '../world-guide';
import { questRows } from './dialogue-rows';
import {
  chapterAfter,
  chaptersOf,
  contractRows,
  contractsLeft,
  countsOf,
  doneRows,
  mapWindow,
  sideRows,
  storyHint,
  storyHintLines,
  storyRows,
} from './journal-model';
import { entry, logOf, spell, testStore } from './quest-fixture';

const open = (over: Parameters<typeof logOf>[0] = {}, level = 3) => {
  const made = testStore({ level });
  made.store.applyLog(logOf(over));
  return made;
};
const areas = TEST_WORLD_GUIDE.zones['zone.test']?.areas ?? [];

describe('window „Úkoly“ (M6.1)', () => {
  it('draws one leaf per chapter: done, now, later, and open when the story was joined later', () => {
    const states = (over: Parameters<typeof logOf>[0], level?: number) =>
      chaptersOf(open(over, level).store, spell).map(({ state }) => state);
    expect(states({})).toEqual(['now', 'later']);
    expect(states({ done: ['quest.hello', 'quest.wolves'] }, 5)).toEqual(['done', 'now']);
    expect(states({}, 9)).toEqual(['open', 'now']);
    expect(states({ done: ['quest.hello', 'quest.wolves', 'quest.beyond'] })).toEqual([
      'done',
      'done',
    ]);
    expect(chaptersOf(open({ done: ['quest.hello'] }).store, spell)[0]).toMatchObject({
      number: 1,
      done: 1,
      total: 2,
      level: 1,
    });
  });

  it('lists the story in its order with the state in words', () => {
    const { store } = open({
      done: ['quest.hello'],
      active: [entry('quest.wolves', { stage: 1, counts: { a: 1, b: 2 } })],
    });
    expect(storyRows(store, 'one', spell)).toMatchObject([
      { questId: 'quest.hello', state: 'done', mark: 'done', usable: true },
      {
        questId: 'quest.wolves',
        state: 'active',
        mark: 'main_run',
        note: 'ui.quests.progress(ui.quests.kill(mob.wolf.name),2,3)',
        share: 2 / 3,
        tracked: true,
      },
    ]);
    expect(storyRows(store, 'two', spell)).toMatchObject([
      { state: 'next', note: 'ui.quests.state.next', usable: false },
    ]);
  });

  it('puts what can be handed in first and filters side quests', () => {
    const { store, carry } = open({ active: [entry('quest.later'), entry('quest.caps')] });
    carry('item.test_draught', 3);
    const none = { region: null, ready: false };
    const ids = (filter: typeof none | { region: string; ready: boolean }) =>
      sideRows(store, filter, areas, { x: 50, z: 20 }, spell).map(({ questId }) => questId);
    expect(ids(none)).toEqual(['quest.caps', 'quest.later']);
    expect(ids({ region: null, ready: true })).toEqual(['quest.caps']);
    // The herbalist stands in the town, outside every biome.
    expect(ids({ region: 'meadow', ready: false })).toEqual([]);
  });

  it('shows running contracts, then what the boards offer today', () => {
    const { store } = open({ active: [entry('contract.wolves', { counts: { a: 1 } })] });
    expect(contractRows(store, spell)).toMatchObject([
      { questId: 'contract.wolves', state: 'active', mark: 'daily_run' },
    ]);
    const fresh = open({}, 6).store;
    expect(contractRows(fresh, spell).map(({ state }) => state)).toEqual(['offer', 'offer']);
    expect(contractRows(fresh, spell)[0]).toMatchObject({ mark: 'daily', giver: 'npc.reeve' });
    // Two a day: the last offers stay visible but cannot be taken.
    const full = open({ doneToday: ['contract.wolves'], active: [entry('contract.x')] }, 6).store;
    expect(contractRows(full, spell)).toMatchObject([
      { questId: 'contract.boars', usable: false },
      { questId: 'contract.wolves', state: 'done' },
    ]);
    expect(contractRows(open({}, 11).store, spell)).toEqual([]);
    // The rest of the daily limit counts only while a board still has something to take.
    expect(contractsLeft(fresh)).toBe(2);
    expect(contractsLeft(open({ doneToday: ['contract.wolves'] }, 6).store)).toBe(1);
    expect(contractsLeft(full)).toBe(0);
    expect(contractsLeft(open({}, 11).store)).toBe(0);
    expect(contractRows(fresh, spell)[0]?.note).toContain('npc.reeve.name');
  });

  it('lists finished quests from the newest and leaves out removed ones', () => {
    const { store } = open({ done: ['quest.hello', 'quest.gone', 'quest.caps'] });
    expect(doneRows(store).map(({ questId }) => questId)).toEqual(['quest.caps', 'quest.hello']);
    expect(countsOf(store)).toEqual({ main: 0, side: 0, contracts: 0, done: 2 });
  });

  it('always names one next step of the story', () => {
    expect(storyHint(open().store)).toMatchObject({ kind: 'quest', giver: 'npc.reeve' });
    expect(storyHint(open({ done: ['quest.hello', 'quest.wolves'] }).store)).toMatchObject({
      kind: 'level',
      level: 5,
    });
    const all = ['quest.hello', 'quest.wolves', 'quest.beyond'];
    expect(storyHint(open({ done: all }).store)).toEqual({ kind: 'end' });
    expect(storyHint(testStore().store)).toBeNull();
  });

  it('says who to talk to while nothing runs, and what comes after a chapter', () => {
    const { store } = open();
    const hint = storyHint(store);
    expect(hint?.kind === 'quest' && storyHintLines(hint, store, spell)).toEqual({
      title: 'quest.hello.name',
      step: 'ui.quests.talk(npc.reeve.name)',
    });
    expect(chapterAfter(store, 'one', spell)).toMatchObject({
      chapter: { id: 'two' },
      waits: true,
    });
    expect(chapterAfter(open({}, 5).store, 'one', spell)?.waits).toBe(false);
    expect(chapterAfter(store, 'two', spell)).toBeNull();
  });

  it('says where to go with a finished quest of the story that nobody follows', () => {
    const { store } = open({
      done: ['quest.hello'],
      active: [entry('quest.wolves', { stage: 1, counts: { b: 3, c: 2 } })],
    });
    expect(store.isReady('quest.wolves')).toBe(true);
    const hint = storyHint(store);
    expect(hint?.kind === 'quest' && storyHintLines(hint, store, spell).step).toBe(
      'ui.quests.turn_in(npc.guard.name)',
    );
  });

  it('cuts the map around the target and the character, inside the zone', () => {
    const zone = { widthM: 1024, depthM: 1024 };
    const target = { x: 500, z: 500, radius: 20 };
    const near = mapWindow(target, { x: 700, z: 500 }, 1.5, zone);
    expect(near.x).toBeLessThan(480);
    expect(near.x + near.width).toBeGreaterThan(700);
    expect(near.width / near.depth).toBeCloseTo(1.5);
    const far = mapWindow(target, { x: 1000, z: 1000 }, 1.5, zone);
    expect(far.x + far.width / 2).toBeCloseTo(500);
    const corner = mapWindow({ x: 5, z: 1020, radius: 30 }, null, 2, zone);
    expect(corner.x).toBe(0);
    expect(corner.z + corner.depth).toBeCloseTo(1024);
  });
});

describe('quest rows of the dialogue (M6.1)', () => {
  const kinds = (npcId: string, made: ReturnType<typeof open>) =>
    questRows(npcId, made.store).map(({ questId, kind }) => `${kind}:${questId}`);

  it('orders ready, new story, new side, running, contracts, soon', () => {
    expect(kinds('npc.reeve', open())).toEqual(['main:quest.hello', 'daily:contract.wolves']);
    expect(kinds('npc.herbalist', open())).toEqual(['side:quest.caps', 'soon:quest.later']);
    const ready = open({ active: [entry('quest.hello', { counts: { a: 1 } })] });
    expect(kinds('npc.guard', ready)).toEqual(['ready:quest.hello']);
    expect(kinds('npc.reeve', ready)).toEqual(['main_run:quest.hello', 'daily:contract.wolves']);
  });

  it('offers nothing while the log is closed', () => {
    const made = open();
    made.store.close();
    expect(kinds('npc.reeve', made)).toEqual([]);
  });
});
