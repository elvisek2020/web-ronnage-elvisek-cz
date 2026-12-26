/** R2.4: a reward that belongs to a set of clothes says what the set gives (docs/milestones/R2.md §26). */
import type { GearSet, ItemCatalog } from '@ronnage/content-schema';
import { beforeEach, describe, expect, it } from 'vitest';
import { spell, testStore } from '../../quests/quest-fixture';
import type { FakeElement } from '../admin/test-dom';
import { byClass, findAll, installFakeDocument } from '../admin/test-dom';
import { aboutItem, rewardList, setWordsOf } from './parts';

const SETS: GearSet[] = [
  {
    id: 'set.test',
    name_key: 'set.test.name',
    pieces: { 'class.warden': ['item.test_helm', 'item.test_boots', 'item.test_gloves'] },
    bonus: [{ worn: 2, stats: { max_hp: 20 } }],
  },
];

describe('rewards of a quest and sets of clothes', () => {
  beforeEach(() => {
    installFakeDocument();
  });

  it('name the set, how much of it is on and every line, by what is worn and not by the bag', () => {
    const { store, carry } = testStore();
    const words = () => setWordsOf('item.test_helm', store, spell, SETS);
    carry('item.test_boots', 1);
    expect(words()).toContain('ui.gear_set.worn(set.test.name,0,3)');
    carry('item.test_boots', 1, 'equip:feet');
    expect(words()).toContain('ui.gear_set.worn(set.test.name,1,3)');
    expect(words()!.split('\n')).toHaveLength(2);
    expect(setWordsOf('item.test_draught', store, spell, SETS)).toBeNull();
    // A build without sets has nothing to say.
    expect(setWordsOf('item.test_helm', store, spell, [])).toBeNull();
  });

  it('say what a thing is and where it comes from, when the content does', () => {
    const { store } = testStore();
    const items = {
      'item.test_ember': { id: 'item.test_ember', descriptionKey: 'item.test_ember.description' },
      'item.test_cap': { id: 'item.test_cap', descriptionKey: null },
    };
    const about = (id: string) => aboutItem(id, store, { items } as unknown as ItemCatalog, spell);
    expect(about('item.test_ember')).toBe('item.test_ember.description');
    expect(about('item.test_cap')).toBeNull();
    expect(about('item.gone')).toBeNull();
  });

  it('stand on the row of the piece and on no other', () => {
    const reward = {
      ...{ xp: 0, gold: 5, choice: [] },
      items: ['item.test_helm', 'item.test_draught'].map((itemId) => ({ itemId, qty: 1 })),
    };
    const list = rewardList(reward, null, spell, '', (id) => (id === 'item.test_helm' ? id : null));
    const rows = findAll(list as unknown as FakeElement, byClass('is-item'));
    expect(rows.map((row) => row.getAttribute('title'))).toEqual(['item.test_helm', null]);
  });
});
