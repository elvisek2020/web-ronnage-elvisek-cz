import type { BranchRule, ClassBranches } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  changedPlaces,
  deeperRanksOf,
  formOf,
  nextRankOf,
  openRanksOf,
  placeOf,
  playedRank,
  ruleIn,
} from './index';

const branch = (id: string, ranks: ClassBranches['stay']['ranks']): ClassBranches['stay'] => ({
  id: `branch.${id}`,
  name_key: `branch.${id}.name`,
  desc_key: `branch.${id}.desc`,
  ranks,
});
const BRANCHES = {
  classes: {
    'class.test': {
      stay: branch('wall', [
        { place: 'skill.old_a', form: 'skill.new_a' },
        { place: 'skill.old_b', form: 'skill.new_b', sp: 10 },
        { place: 'skill.old_c', form: 'skill.new_c', sp: 20 },
      ]),
      go: branch('edge', [
        { place: 'skill.old_b', form: 'skill.new_x' },
        { place: 'skill.old_a', form: 'skill.new_y', sp: 10 },
        { place: 'skill.old_c', form: 'skill.new_z', sp: 20 },
      ]),
    } satisfies ClassBranches,
  },
};
const who = 'class.test';

describe('a branch changes old buttons (ADR 0093)', () => {
  it('nobody without an answer, a class or a content', () => {
    for (const [branches, classId, now] of [
      [BRANCHES, who, null],
      [BRANCHES, 'class.other', { answer: 'stay', rank: 3 }],
      [BRANCHES, 'constructor', { answer: 'stay', rank: 3 }],
      [undefined, who, { answer: 'stay', rank: 3 }],
      [null, who, { answer: 'stay', rank: 3 }],
    ] as const) {
      expect(changedPlaces(branches, classId, now)).toEqual([]);
      expect(formOf(branches, classId, now, 'skill.old_a')).toBe('skill.old_a');
      expect(nextRankOf(branches, classId, now)).toBeNull();
    }
  });

  it('as many as the rank says, each back at its place', () => {
    const now = { answer: 'stay', rank: 2 } as const;
    expect(formOf(BRANCHES, who, now, 'skill.old_a')).toBe('skill.new_a');
    expect(formOf(BRANCHES, who, now, 'skill.old_b')).toBe('skill.new_b');
    expect(formOf(BRANCHES, who, now, 'skill.old_c')).toBe('skill.old_c');
    expect(formOf(BRANCHES, who, now, 'skill.other')).toBe('skill.other');
    expect(placeOf(BRANCHES, who, now, 'skill.new_b')).toBe('skill.old_b');
    expect(placeOf(BRANCHES, who, now, 'skill.new_c')).toBe('skill.new_c');
    // The same rank counts for the other answer.
    expect(formOf(BRANCHES, who, { ...now, answer: 'go' }, 'skill.old_b')).toBe('skill.new_x');
  });

  it('the next one has its price, after the last there is none', () => {
    const next = (rank: number) => nextRankOf(BRANCHES, who, { answer: 'go', rank });
    expect(next(1)).toEqual({ rank: 2, sp: 10 });
    expect(next(2)).toEqual({ rank: 3, sp: 20 });
    expect(next(3)).toBeNull();
    // The first one is no matter of points.
    expect(next(0)).toBeNull();
  });
});

describe('P6: the ranks behind the buttons', () => {
  const RULES: readonly BranchRule[] = [
    { kind: 'swallows_first' },
    { kind: 'stays_lit', within_m: 30 },
    { kind: 'one_rune_is_enough' },
  ];
  const { stay, go } = BRANCHES.classes[who];
  const deeper = stay.ranks.map(({ form }, i) => ({
    ...{ form, level: 21 + i, sp: 30 + i, rule: RULES[i]! },
    ...{ name_key: 'branch.wall.name', desc_key: 'branch.wall.desc' },
  }));
  const withOpen = (open_ranks?: number) => ({
    classes: { [who]: { stay: { ...stay, deeper }, go } },
    ...(open_ranks === undefined ? {} : { open_ranks }),
  });
  const at = (rank: number, answer: 'stay' | 'go' = 'stay') => ({ answer, rank });

  it('sleep unless the content opens them: no next one, and an own rank counts as three', () => {
    for (const branches of [withOpen(), withOpen(3)]) {
      expect(openRanksOf(branches)).toBe(3);
      expect(nextRankOf(branches, who, at(2))).toEqual({ rank: 3, sp: 20 });
      expect(nextRankOf(branches, who, at(3))).toBeNull();
      expect([2, 3, 6].map((rank) => playedRank(branches, rank))).toEqual([2, 3, 3]);
    }
  });

  it('open one after the other, each with its level and price', () => {
    expect(nextRankOf(withOpen(6), who, at(3))).toEqual({ rank: 4, sp: 30, level: 21 });
    expect(nextRankOf(withOpen(6), who, at(5))).toEqual({ rank: 6, sp: 32, level: 23 });
    expect(nextRankOf(withOpen(6), who, at(6))).toBeNull();
    expect(nextRankOf(withOpen(4), who, at(4))).toBeNull();
    // A branch without them ends with its buttons.
    expect(nextRankOf(withOpen(6), who, at(3, 'go'))).toBeNull();
    expect(deeperRanksOf(withOpen(6), who, at(1)).map(({ rank }) => rank)).toEqual([4, 5, 6]);
    expect(deeperRanksOf(withOpen(6), who, at(1, 'go'))).toEqual([]);
    expect(deeperRanksOf(withOpen(6), who, null)).toEqual([]);
  });

  it('rank n + 3 gives the button of rank n its rule and changes no button', () => {
    const rule = (rank: number, form: string) => ruleIn(withOpen(6), who, at(rank), form);
    expect(rule(3, 'skill.new_a')).toBeNull();
    expect(rule(4, 'skill.new_a')).toEqual(RULES[0]);
    expect(rule(4, 'skill.new_b')).toBeNull();
    expect(rule(6, 'skill.new_c')).toEqual(RULES[2]);
    expect(rule(6, 'skill.old_c')).toBeNull();
    expect(ruleIn(withOpen(6), who, null, 'skill.new_a')).toBeNull();
    expect(changedPlaces(withOpen(6), who, at(6))).toEqual(stay.ranks);
  });
});
