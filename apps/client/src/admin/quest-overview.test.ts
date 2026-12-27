import { existsSync, readFileSync } from 'node:fs';
import { questCatalogOf, type QuestCatalog } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { entry, logOf, spell, TEST_DAY, TEST_QUESTS, testStore } from '../quests/quest-fixture';
import {
  EVERYTHING,
  filterOverview,
  levelBands,
  overviewGoals,
  overviewOf,
  overviewState,
  rowAfterKey,
  type OverviewSection,
} from './quest-overview';

const [hello, wolves, beyond, caps, later] = TEST_QUESTS.quests;
/** The small catalog with a quest of one class, one after the story and one after that. */
const CATALOG: QuestCatalog = {
  ...TEST_QUESTS,
  quests: [
    hello!,
    wolves!,
    beyond!,
    caps!,
    later!,
    { ...caps!, id: 'quest.runes', min_level: 2, classes: ['class.rune_mage'] },
    { ...caps!, id: 'quest.second', min_level: 1, requires: { quests: ['quest.first'] } },
    { ...caps!, id: 'quest.first', min_level: 1, requires: { quests: ['quest.wolves'] } },
  ],
};

function overview(level = 3) {
  const { store, carry } = testStore({ level, catalog: CATALOG });
  const sections = overviewOf(CATALOG, store.words, spell);
  const find = (id: string) => sections.flatMap(({ entries }) => entries).find((e) => e.id === id)!;
  return {
    store,
    carry,
    sections,
    find,
    state: (id: string) => overviewState(find(id), CATALOG, store),
  };
}
const idsOf = (sections: readonly OverviewSection[]) =>
  sections.map(({ id, entries }) => [id, entries.map((one) => one.id)]);

describe('groups of the overview', () => {
  it('puts every quest once: chapters, regions, what opens it, boards', () => {
    const { sections } = overview();
    const groups = sections.map(({ group }) => group);
    expect(groups).toEqual([...groups].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)));
    const all = sections.flatMap(({ entries }) => entries.map(({ id }) => id));
    expect([...all].sort()).toEqual(
      [
        ...CATALOG.quests.map(({ id }) => id),
        ...CATALOG.boards.flatMap(({ contracts }) => contracts.map(({ id }) => id)),
      ].sort(),
    );
    expect(idsOf(sections).slice(0, 2)).toEqual([
      ['main:one', ['quest.hello', 'quest.wolves']],
      ['main:two', ['quest.beyond']],
    ]);
    // The second one waits for the first, both stand under the quest of the story.
    expect(idsOf(sections)).toContainEqual([
      'opened:quest.wolves',
      ['quest.second', 'quest.first'],
    ]);
    expect(idsOf(sections)).toContainEqual(['opened:', ['quest.runes']]);
  });

  it('knows what a quest waits for and what waits for it', () => {
    const { find } = overview();
    expect(find('quest.beyond')).toMatchObject({ orLevel: 9, level: 5 });
    expect(find('quest.beyond').after.map(({ id }) => id)).toEqual(['quest.wolves']);
    expect(find('quest.wolves').follows.map(({ id }) => id)).toEqual([
      'quest.beyond',
      'quest.first',
    ]);
    expect(find('quest.hello').turnIn).not.toBeNull();
    expect(find('quest.caps').turnIn).toBeNull();
  });
});
const ORDER = ['main', 'side', 'opened', 'contracts'];

describe('filter', () => {
  const words = { ...EVERYTHING };
  const sections: OverviewSection[] = [
    ['main', 1, 'popel ve vetru ritual'],
    ['side', 6, 'medova louka vcelarka miluna'],
    ['contracts', 12, 'vlci hlidka'],
  ].map(([group, level, searchKey]) => ({
    id: String(group),
    group,
    title: '',
    note: null,
    entries: [{ id: `quest.${String(group)}`, group, level, searchKey }],
  })) as unknown as OverviewSection[];

  it('finds every word without diacritics, and counts each group whichever is chosen', () => {
    expect(filterOverview(sections, { ...words, query: ' MEDOVÁ  Včel ' }).ids).toEqual([
      'quest.side',
    ]);
    const view = filterOverview(sections, { ...words, group: 'main', query: 'v' });
    expect(view.ids).toEqual(['quest.main']);
    expect(view.counts).toEqual({ all: 3, main: 1, side: 1, opened: 0, contracts: 1 });
    expect(filterOverview(sections, { ...words, query: 'medova hlidka' }).ids).toEqual([]);
  });

  it('cuts the levels by five', () => {
    const bands = levelBands(sections);
    expect(bands).toEqual([
      { from: 1, to: 5 },
      { from: 6, to: 10 },
      { from: 11, to: 15 },
    ]);
    expect(filterOverview(sections, { ...words, band: bands[1]! }).ids).toEqual(['quest.side']);
  });

  it('moves through the rows that are left', () => {
    const ids = ['a', 'b', 'c'];
    expect(rowAfterKey(ids, 'a', 'ArrowDown')).toBe('b');
    expect(rowAfterKey(ids, 'a', 'ArrowUp')).toBe('a');
    expect(rowAfterKey(ids, null, 'ArrowDown')).toBe('a');
    expect(rowAfterKey(ids, 'a', 'PageDown')).toBe('c');
    expect(rowAfterKey(ids, 'b', 'End')).toBe('c');
    expect(rowAfterKey(ids, 'b', 'Enter')).toBeNull();
    expect(rowAfterKey([], null, 'ArrowDown')).toBeNull();
  });
});

describe('state for the own character', () => {
  it('says nothing while the own log is closed', () => {
    expect(overview().state('quest.hello')).toEqual({ state: 'unknown', reasons: [] });
  });

  it('done, running, ready, open, and why not yet', () => {
    const { store, carry, state } = overview();
    store.applyLog(logOf({ done: ['quest.hello'], active: [entry('quest.caps')] }));
    expect(state('quest.hello').state).toBe('done');
    expect(state('quest.caps').state).toBe('active');
    carry('item.test_draught', 3);
    expect(state('quest.caps').state).toBe('ready');
    expect(state('quest.wolves').state).toBe('open');
    expect(state('quest.later')).toEqual({
      state: 'closed',
      reasons: [{ kind: 'level', level: 4 }],
    });
    expect(state('quest.runes')).toEqual({ state: 'other_class', reasons: [{ kind: 'class' }] });
    expect(state('quest.beyond').reasons).toMatchObject([
      { kind: 'quests', quests: [{ id: 'quest.wolves' }], orLevel: 9 },
      { kind: 'level', level: 5 },
    ]);
  });

  it('contracts: of today, the daily limit, the level of the board', () => {
    const at = (level: number, over = {}) => {
      const own = overview(level);
      own.store.applyLog(logOf(over));
      return own;
    };
    expect(at(3).state('contract.wolves').state).toBe('open');
    expect(at(3).state('contract.boars').reasons).toEqual([{ kind: 'level', level: 6 }]);
    expect(at(11).state('contract.boars')).toEqual({
      state: 'over',
      reasons: [{ kind: 'too_high', level: 10 }],
    });
    expect(at(8, { doneToday: ['contract.wolves'] }).state('contract.wolves').state).toBe('done');
    const spent = { doneToday: ['contract.wolves', 'contract.other'] };
    expect(at(8, spent).state('contract.boars').reasons).toEqual([{ kind: 'limit', count: 2 }]);
    expect(at(8, { day: '' }).state('contract.boars').state).toBe('unknown');
  });

  it('shows the pieces of a running quest step by step', () => {
    const { store, find } = overview();
    const goals = () => overviewGoals(find('quest.wolves'), store.words, store);
    expect(goals().map((step) => step.map(({ have, need }) => [have, need]))).toEqual([
      [[null, 1]],
      [
        [null, 3],
        [null, 2],
      ],
    ]);
    store.applyLog(
      logOf({ active: [entry('quest.wolves', { stage: 1, counts: { a: 1, b: 2 } })] }),
    );
    expect(goals().map((step) => step.map(({ have }) => have))).toEqual([[1], [2, 0]]);
  });
});

const DIST = new URL('../../../../content/dist/content.bundle.json', import.meta.url);
describe.skipIf(!existsSync(DIST))('the quests of the game', () => {
  const catalog = questCatalogOf(JSON.parse(readFileSync(DIST, 'utf8')) as never)!;

  it('are all there once, and whoever cannot take one hears why', () => {
    const { store } = testStore({ level: 1, catalog });
    const sections = overviewOf(catalog, store.words, spell);
    const entries = sections.flatMap((section) => section.entries);
    const count =
      catalog.quests.length +
      catalog.boards.reduce((sum, board) => sum + board.contracts.length, 0);
    expect(new Set(entries.map(({ id }) => id)).size).toBe(count);
    expect(entries).toHaveLength(count);
    expect(sections.filter(({ group }) => group === 'main')).toHaveLength(catalog.chapters.length);
    for (const level of [1, 12, 23]) {
      store.setLevel(level);
      store.applyLog(logOf({ day: TEST_DAY }));
      for (const one of entries) {
        const { reasons, state } = overviewState(one, catalog, store);
        expect([one.id, reasons.length > 0]).toEqual([
          one.id,
          ['closed', 'over', 'other_class'].includes(state),
        ]);
      }
    }
  });
});
