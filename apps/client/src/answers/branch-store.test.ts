import { describe, expect, it } from 'vitest';
import { TEST_BRANCH_GUIDE, withDeeper } from './answers-fixture';
import { type AnswerChange, BranchStore } from './branch-store';

function store(guide: typeof TEST_BRANCH_GUIDE | null = TEST_BRANCH_GUIDE) {
  const branches = new BranchStore(guide, 'class.warden');
  const heard: AnswerChange[] = [];
  branches.onChange((change) => heard.push(change));
  return { branches, heard };
}

describe('BranchStore', () => {
  it('without a word every button is what it was', () => {
    const { branches, heard } = store();
    expect(branches.now()).toBeNull();
    expect(branches.state()).toBeNull();
    expect(branches.changed()).toEqual([]);
    expect(branches.formOf('skill.iron_skin')).toBe('skill.iron_skin');
    branches.clear();
    expect(heard).toEqual([]);
  });

  it('a stored answer comes back quietly, a new button is news', () => {
    const { branches, heard } = store();
    branches.tell({ answer: 'stay', rank: 1, again: true });
    expect(branches.formOf('skill.iron_skin')).toBe('skill.brace');
    expect(branches.formOf('skill.battle_cry')).toBe('skill.battle_cry');
    branches.tell({ answer: 'stay', rank: 2 });
    expect(branches.formOf('skill.battle_cry')).toBe('skill.come_here');
    expect(branches.changed().map(({ form }) => form)).toEqual(['skill.brace', 'skill.come_here']);
    expect(heard).toEqual([
      { places: ['skill.iron_skin'], isNews: false },
      { places: ['skill.battle_cry'], isNews: true },
    ]);
  });

  it('a lent answer counts instead of the own one, and then the own one again', () => {
    const { branches, heard } = store();
    branches.tell({ answer: 'stay', rank: 2, again: true });
    branches.tell({ answer: 'stay', rank: 2, lent: { answer: 'go', rank: 1, by: 'trial' } });
    expect(branches.now()).toEqual({ answer: 'go', rank: 1 });
    expect(branches.formOf('skill.iron_skin')).toBe('skill.open_wound');
    expect(branches.formOf('skill.battle_cry')).toBe('skill.battle_cry');
    branches.tell({ answer: 'stay', rank: 2 });
    expect(branches.formOf('skill.iron_skin')).toBe('skill.brace');
    expect(heard.slice(1)).toEqual([
      { places: ['skill.iron_skin', 'skill.battle_cry'], isNews: true },
      { places: ['skill.iron_skin', 'skill.battle_cry'], isNews: true },
    ]);
  });

  it('after self nothing counts until it is said again; given back is nothing', () => {
    const { branches, heard } = store();
    branches.tell({ answer: null, rank: 0, lent: { answer: 'go', rank: 3, by: 'staff' } });
    expect(branches.changed()).toHaveLength(3);
    branches.clear();
    expect(branches.now()).toBeNull();
    expect(heard.at(-1)).toMatchObject({ isNews: false });
    branches.tell({ answer: null, rank: 0 });
    expect(branches.state()).toBeNull();
    expect(heard.at(-1)).toEqual({ places: [], isNews: true });
  });

  it('P6: an own rank has the rules that are open, a lent one all of them', () => {
    const rulesOf = (open: number, state: Parameters<BranchStore['tell']>[0]) => {
      const { branches } = store(withDeeper(TEST_BRANCH_GUIDE, open));
      branches.tell(state);
      const forms = ['skill.brace', 'skill.come_here', 'skill.give_back'];
      return forms.map((form) => branches.ruleOf(form)?.kind ?? null);
    };
    const all = ['swallows_first', 'one_rune_is_enough', 'next_cast_at_once'];
    expect(rulesOf(6, { answer: 'stay', rank: 6 })).toEqual(all);
    expect(rulesOf(6, { answer: 'stay', rank: 4 })).toEqual([all[0], null, null]);
    expect(rulesOf(3, { answer: 'stay', rank: 6 })).toEqual([null, null, null]);
    const lent = { answer: 'stay', rank: 6, by: 'staff' } as const;
    expect(rulesOf(3, { answer: 'go', rank: 2, lent })).toEqual(all);
    expect(rulesOf(6, { answer: null, rank: 0 })).toEqual([null, null, null]);
  });

  it('P6: a rule that comes to a button is news of that button; the button keeps its form', () => {
    const { branches, heard } = store(withDeeper(TEST_BRANCH_GUIDE, 6));
    branches.tell({ answer: 'stay', rank: 3, again: true });
    branches.tell({ answer: 'stay', rank: 4 });
    branches.tell({ answer: 'stay', rank: 4 });
    expect(heard.slice(1)).toEqual([
      { places: ['skill.iron_skin'], isNews: true },
      { places: [], isNews: true },
    ]);
    expect(branches.deeperOf('skill.brace')).toMatchObject({ name_key: 'branch.wall.rank_4.name' });
    expect(branches.deeperOf('skill.iron_skin')).toBeNull();
    expect(branches.formWith('swallows_first')).toBe('skill.brace');
    expect(branches.formWith('one_rune_is_enough')).toBeNull();
    // Bought once and closed again: nothing lights up for it.
    const closed = store(withDeeper(TEST_BRANCH_GUIDE, 3));
    closed.branches.tell({ answer: 'stay', rank: 3, again: true });
    closed.branches.tell({ answer: 'stay', rank: 6 });
    expect(closed.heard.at(-1)!.places).toEqual([]);
  });

  it('a build without a guide knows the answer, but no button changes', () => {
    const { branches } = store(null);
    branches.tell({ answer: 'go', rank: 3 });
    expect(branches.now()).toEqual({ answer: 'go', rank: 3 });
    expect(branches.formOf('skill.iron_skin')).toBe('skill.iron_skin');
  });
});
