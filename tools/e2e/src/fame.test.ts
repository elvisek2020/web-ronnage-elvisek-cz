import type { HallOfFameResponse, HallOfFameRow } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { fameProblems } from './fame-scenario';

const row = (more: Partial<HallOfFameRow> = {}): HallOfFameRow => ({
  rank: 1,
  name: 'Vlasta',
  classId: 'class.warden',
  level: 5,
  xpPct: 10,
  quests: 0,
  discoveries: 0,
  ...more,
});
const fame = (boards: Partial<HallOfFameResponse['boards']>, total = 3): HallOfFameResponse => ({
  ageS: 0,
  total,
  boards: { level: [], quests: [], discoveries: [], ...boards },
  own: null,
});

describe('boards of the hall of fame', () => {
  it('accepts shared ranks', () => {
    const quests = [row({ quests: 4 }), row({ quests: 4 }), row({ rank: 3, quests: 1 })];
    expect(fameProblems(fame({ level: [row()], quests }))).toEqual([]);
    expect(fameProblems(fame({}, 0))).toEqual([]);
  });

  it('sees a wrong order, rank, length and an empty result', () => {
    expect(fameProblems(fame({ level: [row(), row({ rank: 2, xpPct: 11 })] }))).toHaveLength(1);
    expect(fameProblems(fame({ level: [row({ rank: 2 })] }))).toHaveLength(1);
    expect(fameProblems(fame({ level: [row(), row()] }, 1))).toHaveLength(1);
    expect(fameProblems(fame({ discoveries: [row()] }))).toHaveLength(1);
  });
});
