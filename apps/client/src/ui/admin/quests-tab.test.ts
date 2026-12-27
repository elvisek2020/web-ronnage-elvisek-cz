import { beforeEach, describe, expect, it } from 'vitest';
import { entry, logOf, spell, TEST_QUESTS, testStore } from '../../quests/quest-fixture';
import { createQuestsTab } from './quests-tab';
import {
  byAttr,
  byClass,
  byTestId,
  find,
  findAll,
  installFakeDocument,
  type FakeElement,
} from './test-dom';

beforeEach(installFakeDocument);

function open() {
  const own = testStore();
  own.store.applyLog(logOf({ done: ['quest.hello'] }));
  const tab = createQuestsTab({ t: spell, catalog: TEST_QUESTS, items: null, log: own.store });
  const root = tab.element as unknown as FakeElement;
  const row = (id: string) => find(root, byAttr('data-task', id));
  return {
    ...own,
    tab,
    root,
    row,
    shown: () =>
      findAll(root, byClass('admin-quests__row'))
        .filter((node) => !node.isHiddenDeep)
        .map((node) => node.getAttribute('data-task')),
    current: () => find(root, byAttr('aria-current', 'true')).getAttribute('data-task'),
    page: () => find(root, byTestId('admin-quests-page')),
    search: (query: string) => {
      const field = find(root, byTestId('admin-quests-search'));
      field.value = query;
      field.dispatch('input');
    },
    focused: () => (document.activeElement as unknown as FakeElement).getAttribute('data-task'),
  };
}

describe('tab „Úkoly“ of „Správa hry“', () => {
  it('opens with every quest, at the next step of the own story', () => {
    const { current, page, row, shown } = open();
    expect(shown()).toHaveLength(7);
    expect(current()).toBe('quest.wolves');
    expect(page().textContent).toContain('quest.wolves.summary');
    expect(row('quest.hello').textContent).toContain('ui.admin.quests.state.done');
  });

  it('search and groups hide rows, the page follows to one in sight, and everything comes back', () => {
    const { current, page, root, search, shown } = open();
    find(root, byAttr('data-group', 'contracts')).click();
    expect(shown()).toEqual(['contract.wolves', 'contract.boars']);
    expect(current()).toBe('contract.wolves');
    search('nothing like that');
    expect(shown()).toEqual([]);
    expect(page().hidden).toBe(true);
    find(find(root, byClass('admin-quests__empty')), byClass('admin-btn')).click();
    expect(shown()).toHaveLength(7);
    expect(page().hidden).toBe(false);
  });

  it('arrows move through the rows and take the focus along; from the search they leave it there', () => {
    const { current, focused, root, row } = open();
    row('quest.wolves').focus();
    find(root, byTestId('admin-quests-list')).dispatch('keydown', { key: 'ArrowDown' });
    expect([current(), focused()]).toEqual(['quest.beyond', 'quest.beyond']);
    const field = find(root, byTestId('admin-quests-search'));
    field.focus();
    field.dispatch('keydown', { key: 'ArrowUp' });
    expect([current(), focused()]).toEqual(['quest.wolves', null]);
  });

  it('the name of another quest leads to its row, also to one the filter hides', () => {
    const { current, page, search, shown } = open();
    search('quest.beyond');
    expect(shown()).toEqual(['quest.beyond']);
    find(page(), byAttr('data-link', 'quest.wolves')).click();
    expect(current()).toBe('quest.wolves');
    expect(shown()).toHaveLength(7);
  });

  it('a change of the own log writes over the states and keeps the rows', () => {
    const { page, row, store, tab } = open();
    const before = row('quest.wolves');
    store.applyUpdate({
      change: 'accepted',
      questId: 'quest.wolves',
      entry: entry('quest.wolves'),
    });
    expect(row('quest.wolves')).toBe(before);
    expect(before.textContent).toContain('ui.admin.quests.state.active');
    expect(page().textContent).toContain('ui.admin.quests.state.active');
    tab.dispose();
    store.applyUpdate({ change: 'abandoned', questId: 'quest.wolves', entry: null });
    expect(before.textContent).toContain('ui.admin.quests.state.active');
  });
});
