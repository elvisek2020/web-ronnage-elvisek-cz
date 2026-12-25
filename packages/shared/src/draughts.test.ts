import { describe, expect, it } from 'vitest';
import { bestDraught, defaultBar, type DraughtItem } from './draughts';

const items: DraughtItem[] = [
  { id: 'small', draught: 'healing', reqLevel: 1, use: { amount: 60 } },
  { id: 'grand', draught: 'healing', reqLevel: 15, use: { amount: 300 } },
  { id: 'strong', draught: 'healing', reqLevel: 8, use: { amount: 150 } },
  { id: 'tonic', draught: 'mana', reqLevel: 1, use: { amount: 40 } },
  { id: 'bread', reqLevel: 1, use: { amount: 40 } },
];
const bag = (counts: Record<string, number>) => (id: string) => counts[id] ?? 0;

describe('bestDraught (M4.18)', () => {
  it('takes the strongest one that is carried and allowed', () => {
    const have = bag({ small: 3, strong: 1, grand: 5, bread: 9 });
    expect(bestDraught(items, 'healing', 9, have)).toMatchObject({
      carried: true,
      item: { id: 'strong' },
    });
    expect(bestDraught(items, 'healing', 20, have)).toMatchObject({ item: { id: 'grand' } });
    expect(bestDraught(items, 'healing', 1, have)).toMatchObject({ item: { id: 'small' } });
  });

  it('without one shows the weakest of the kind, never food', () => {
    expect(bestDraught(items, 'healing', 9, bag({ bread: 4 }))).toMatchObject({
      carried: false,
      item: { id: 'small' },
    });
    expect(bestDraught(items, 'mana', 9, bag({}))).toMatchObject({
      carried: false,
      item: { id: 'tonic' },
    });
    expect(bestDraught([], 'mana', 9, bag({}))).toBeNull();
  });
});

describe('defaultBar (M4.18)', () => {
  const show = (skills: string, slots: number, known?: string) =>
    defaultBar(skills.split(''), slots, known?.split(''))
      .map((entry) => entry?.id ?? '-')
      .join(' ');

  it('is 1-5 skills, 7 healing, 8 mana', () => {
    expect(show('abcde', 10)).toBe('a b c d e - healing mana - -');
    expect(show('a', 10)).toBe('a - - - - - healing mana - -');
  });

  it('puts further skills into the empty places and fits any number of slots', () => {
    expect(show('abcdefghi', 10, 'abcdefghi')).toBe('a b c d e f healing mana g h');
    expect(show('abc', 2)).toBe('a b');
    expect(show('', 7)).toBe('- - - - - - healing');
  });

  it('R2.1: skills behind the fifth only once they are known, over both pages', () => {
    expect(show('abcdefg', 10)).toBe('a b c d e - healing mana - -');
    expect(show('abcdefg', 10, 'abf')).toBe('a b c d e f healing mana - -');
    expect(show('abcdefghijk', 20, 'abcdefghijk')).toBe(
      'a b c d e f healing mana g h i j k - - - - - - -',
    );
  });
});
