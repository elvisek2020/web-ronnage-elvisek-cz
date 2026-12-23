/** M6.1 (docs/milestones/M6.1.md §3.6, §15): the contract day changes at 04:00 Europe/Prague. */
import { describe, expect, it } from 'vitest';
import { questDay, questDayBefore } from '../src/characters/quest-day';

const DAILY = { timezone: 'Europe/Prague', reset_at: '04:00', max_per_day: 5 };
const at = (iso: string) => questDay(Date.parse(iso), DAILY);
const utc = (iso: string) => Date.parse(iso);

describe('questDay', () => {
  it('03:59 belongs to yesterday, 04:00 to the new day (winter: UTC+1)', () => {
    expect(at('2026-12-23T02:59:59.999Z')).toEqual({
      day: '2026-12-22',
      endsAtMs: utc('2026-12-23T03:00:00Z'),
    });
    expect(at('2026-12-23T03:00:00Z')).toEqual({
      day: '2026-12-23',
      endsAtMs: utc('2026-12-24T03:00:00Z'),
    });
    expect(at('2026-12-31T23:30:00Z').day).toBe('2026-12-31');
    expect(at('2027-01-01T02:00:00Z').day).toBe('2026-12-31');
  });

  it('summer time: 04:00 is 02:00 UTC', () => {
    expect(at('2026-07-01T01:59:00Z').day).toBe('2026-06-30');
    expect(at('2026-07-01T02:00:00Z').day).toBe('2026-07-01');
  });

  it('the night to summer time has 23 hours, the night back 25', () => {
    // 29 March 2026: 02:00 → 03:00.
    const spring = at('2026-03-28T12:00:00Z');
    expect(spring).toEqual({ day: '2026-03-28', endsAtMs: utc('2026-03-29T02:00:00Z') });
    expect(at('2026-03-29T01:59:59Z').day).toBe('2026-03-28');
    expect(at('2026-03-29T02:00:00Z').day).toBe('2026-03-29');
    expect(spring.endsAtMs - utc('2026-03-28T03:00:00Z')).toBe(23 * 3600_000);
    // 25 October 2026: 03:00 → 02:00; the second 02:30 is still the old day.
    const autumn = at('2026-10-24T12:00:00Z');
    expect(autumn).toEqual({ day: '2026-10-24', endsAtMs: utc('2026-10-25T03:00:00Z') });
    expect(at('2026-10-25T01:30:00Z').day).toBe('2026-10-24');
    expect(at('2026-10-25T03:00:00Z').day).toBe('2026-10-25');
    expect(autumn.endsAtMs - utc('2026-10-24T02:00:00Z')).toBe(25 * 3600_000);
  });

  it('a reset time inside the spring gap starts right after it; every instant has one day', () => {
    const gap = { ...DAILY, reset_at: '02:30' };
    expect(questDay(utc('2026-03-29T00:59:00Z'), gap).day).toBe('2026-03-28');
    expect(questDay(utc('2026-03-29T01:00:00Z'), gap).day).toBe('2026-03-29');
    for (const start of ['2026-03-27T00:00:00Z', '2026-10-23T00:00:00Z']) {
      let previous = questDay(utc(start), DAILY);
      for (let ms = utc(start); ms < utc(start) + 4 * 86_400_000; ms += 600_000) {
        const now = questDay(ms, DAILY);
        expect(now.endsAtMs).toBeGreaterThan(ms);
        if (now.day !== previous.day) expect(ms).toBeGreaterThanOrEqual(previous.endsAtMs);
        else expect(now.endsAtMs).toBe(previous.endsAtMs);
        previous = now;
      }
    }
  });

  it('counts days back over months and years', () => {
    expect(questDayBefore('2027-01-01', 1)).toBe('2026-12-31');
    expect(questDayBefore('2028-03-01', 1)).toBe('2028-02-29');
  });
});
