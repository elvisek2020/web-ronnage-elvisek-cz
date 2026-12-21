import type { ProgressMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { M4_LIMITS, freshM4Player, progressMismatch } from './m4';

const p = (level: number, xp: number, xpToNext: number, sp: number): ProgressMessage => ({
  level,
  xp,
  xpToNext,
  sp,
});

describe('freshM4Player', () => {
  it('generates a .test e-mail and a letters-only warden name of 13 characters', () => {
    const a = freshM4Player();
    const b = freshM4Player();
    expect(a.email).toMatch(/^e2e-m4-[0-9a-f]{12}@ronnage\.test$/);
    expect(a.email).not.toBe(b.email);
    expect(a.characterName).toMatch(/^Lovec[a-z]{8}$/);
    expect([...a.characterName].length).toBeLessThanOrEqual(16);
    expect(a.classId).toBe('class.warden');
    expect(freshM4Player(() => 0).characterName).toBe('Lovecaaaaaaaa');
  });
});

describe('progressMismatch', () => {
  const gain = { xp: 40, sp: 3, source: 7 };

  it('adds xp and sp without a level-up', () => {
    expect(progressMismatch(p(1, 0, 100, 0), gain, p(1, 40, 100, 3), undefined)).toBeNull();
    expect(progressMismatch(p(1, 0, 100, 0), gain, p(1, 39, 100, 3), undefined)).toContain(
      'expected level 1 xp 40',
    );
    expect(progressMismatch(p(1, 0, 100, 0), gain, p(1, 40, 100, 2), undefined)).toContain('sp 2');
  });

  it('carries the remainder into the next level on a level-up', () => {
    expect(progressMismatch(p(1, 80, 100, 6), gain, p(2, 20, 528, 9), 2)).toBeNull();
    expect(progressMismatch(p(1, 80, 100, 6), gain, p(2, 0, 528, 9), 2)).toContain('= 20');
    expect(progressMismatch(p(1, 80, 100, 6), gain, p(1, 120, 100, 9), 2)).toContain(
      'expected the level_up level 2',
    );
    // Several levels at once: only the range is checked.
    expect(
      progressMismatch(p(1, 0, 100, 0), { ...gain, xp: 700 }, p(3, 72, 1397, 3), 3),
    ).toBeNull();
    // Cap: xp 0, xpToNext 0.
    expect(
      progressMismatch(p(19, 0, 117222, 0), { ...gain, xp: 200000 }, p(20, 0, 0, 3), 20),
    ).toBeNull();
    expect(
      progressMismatch(p(19, 0, 117222, 0), { ...gain, xp: 200000 }, p(20, 5, 0, 3), 20),
    ).toContain('xp outside');
  });

  it('keeps the M4.md §9 limits', () => {
    expect(M4_LIMITS.budget).toBe(180_000);
    expect(M4_LIMITS.huntBudget).toBe(75_000);
    expect(M4_LIMITS.minHpShare).toBe(0.35);
  });
});
