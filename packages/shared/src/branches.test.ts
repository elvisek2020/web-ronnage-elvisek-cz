import type { ClassBranches } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { changedPlaces, formOf, nextRankOf, placeOf } from './index';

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
