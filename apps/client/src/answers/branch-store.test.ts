import { describe, expect, it } from 'vitest';
import { TEST_BRANCH_GUIDE } from './answers-fixture';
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

  it('a build without a guide knows the answer, but no button changes', () => {
    const { branches } = store(null);
    branches.tell({ answer: 'go', rank: 3 });
    expect(branches.now()).toEqual({ answer: 'go', rank: 3 });
    expect(branches.formOf('skill.iron_skin')).toBe('skill.iron_skin');
  });
});
