import type { HallOfFameResponse, HallOfFameRow } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { famePage } from './fame-model';

const t = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}(${Object.values(params).join('|')})` : key;
const row = (rank: number, name: string, over: Partial<HallOfFameRow> = {}): HallOfFameRow => ({
  rank,
  name,
  classId: 'class.warden',
  level: 4,
  xpPct: 30,
  quests: 2,
  discoveries: 5,
  ...over,
});
const answer = (over: Partial<HallOfFameResponse> = {}): HallOfFameResponse => ({
  ageS: 3,
  total: 80,
  boards: { level: [row(1, 'Bára'), row(2, 'Vlasta')], quests: [row(1, 'Bára')], discoveries: [] },
  own: { level: row(2, 'Vlasta'), quests: row(61, 'Vlasta', { quests: 1 }), discoveries: null },
  ...over,
});

describe('famePage', () => {
  it('marks the own row in the list and shows it below when it is further', () => {
    const level = famePage(answer(), 'level', t);
    expect(level.lines.map(({ name, own }) => [name, own])).toEqual([
      ['Bára', false],
      ['Vlasta', true],
    ]);
    expect(level.below).toBeNull();
    expect(level.note).toBe('ui.fame.own_rank(2|80)');
    const quests = famePage(answer(), 'quests', t);
    expect(quests.below).toMatchObject({ rank: 61, own: true, result: 'ui.fame.quests_value(1)' });
  });

  it('levels have the way to the next one, counts the level', () => {
    const top = answer({ boards: { ...answer().boards, level: [row(1, 'A', { xpPct: 100 })] } });
    expect(famePage(answer(), 'level', t).lines[0]).toMatchObject({ xpPct: 30, side: null });
    expect(famePage(top, 'level', t).lines[0]).toMatchObject({
      xpPct: null,
      side: 'ui.fame.max_level',
    });
    expect(famePage(answer(), 'quests', t).lines[0]).toMatchObject({
      xpPct: null,
      side: 'ui.fame.level(4)',
    });
  });

  it('says why there is no own place, and when nobody else is there', () => {
    const empty = famePage(answer(), 'discoveries', t);
    expect(empty).toMatchObject({ empty: true, note: 'ui.fame.own_none_discoveries' });
    expect(famePage(answer({ own: null }), 'quests', t).note).toBe('ui.fame.own_none');
    expect(famePage(answer({ total: 1 }), 'level', t).note).toBe('ui.fame.alone');
  });
});
