/**
 * M5.1 (docs/milestones/M5.1.md §7.6, ADR 0033 §2): the server's calendar helpers with fixed
 * instants – the weekend window in Europe/Prague in winter (CET) and summer (CEST) time, the DST
 * switch nights, schedule edge minutes, `from` > `to` wrap, overlapping windows.
 */
import { EventsContentSchema, type EventsContent } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  dueInvasions,
  localTimeToInstant,
  nextInvasion,
  scheduledXpBoostAt,
} from '../src/events/schedule';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const utc = (iso: string) => Date.parse(iso);

function events(overrides: Partial<Record<keyof EventsContent, unknown>> = {}): EventsContent {
  return EventsContentSchema.parse({
    timezone: 'Europe/Prague',
    xp_boost: {
      max_factor: 3,
      manual_max_hours: 72,
      windows: [
        {
          id: 'weekend',
          factor: 2,
          from: { day: 'sat', time: '00:00' },
          to: { day: 'mon', time: '00:00' },
        },
      ],
    },
    schedule: { invasions: [{ event: 'event.ashen_raid', days: ['sat', 'sun'], at: '19:00' }] },
    ...overrides,
  });
}

describe('localTimeToInstant', () => {
  it('converts winter (CET, +1) and summer (CEST, +2) wall times', () => {
    expect(localTimeToInstant('Europe/Prague', 2026, 12, 26, 0, 0)).toBe(
      utc('2026-12-25T23:00:00Z'),
    );
    expect(localTimeToInstant('Europe/Prague', 2026, 7, 4, 0, 0)).toBe(utc('2026-07-03T22:00:00Z'));
  });

  it('returns null inside the spring gap and the first occurrence in the autumn overlap', () => {
    // 2027-03-28: 02:00 CET → 03:00 CEST.
    expect(localTimeToInstant('Europe/Prague', 2027, 3, 28, 2, 30)).toBeNull();
    expect(localTimeToInstant('Europe/Prague', 2027, 3, 28, 3, 0)).toBe(
      utc('2027-03-28T01:00:00Z'),
    );
    // 2026-10-25: 03:00 CEST → 02:00 CET; 02:30 exists twice (00:30Z and 01:30Z).
    expect(localTimeToInstant('Europe/Prague', 2026, 10, 25, 2, 30)).toBe(
      utc('2026-10-25T00:30:00Z'),
    );
  });
});

describe('scheduledXpBoostAt', () => {
  const content = events();

  it('is null without content or windows', () => {
    expect(scheduledXpBoostAt(undefined, utc('2026-12-26T12:00:00Z'))).toBeNull();
    expect(
      scheduledXpBoostAt(
        events({ xp_boost: { max_factor: 3, manual_max_hours: 72, windows: [] } }),
        utc('2026-12-26T12:00:00Z'),
      ),
    ).toBeNull();
  });

  it('starts at Saturday 00:00 and ends at Monday 00:00 Prague time in winter', () => {
    const saturday = utc('2026-12-25T23:00:00Z'); // Sat 2026-12-26 00:00 CET
    const monday = utc('2026-12-27T23:00:00Z'); // Mon 2026-12-28 00:00 CET
    expect(scheduledXpBoostAt(content, saturday - 1000)).toBeNull();
    expect(scheduledXpBoostAt(content, saturday)).toEqual({
      windowId: 'weekend',
      factor: 2,
      endsAtMs: monday,
    });
    expect(scheduledXpBoostAt(content, monday - 1000)?.endsAtMs).toBe(monday);
    expect(scheduledXpBoostAt(content, monday)).toBeNull();
    // Friday noon and Wednesday: nothing.
    expect(scheduledXpBoostAt(content, utc('2026-12-25T11:00:00Z'))).toBeNull();
    expect(scheduledXpBoostAt(content, utc('2026-12-23T11:00:00Z'))).toBeNull();
  });

  it('uses the summer offset (CEST, +2)', () => {
    const saturday = utc('2026-07-03T22:00:00Z'); // Sat 2026-07-04 00:00 CEST
    const monday = utc('2026-07-05T22:00:00Z');
    expect(scheduledXpBoostAt(content, saturday - 1)).toBeNull();
    expect(scheduledXpBoostAt(content, saturday)?.endsAtMs).toBe(monday);
    expect(scheduledXpBoostAt(content, saturday + 23 * HOUR)?.factor).toBe(2);
    expect(scheduledXpBoostAt(content, monday)).toBeNull();
  });

  it('ends at the right instant over the autumn DST weekend (25 hour Sunday)', () => {
    // Sat 2026-10-24 00:00 CEST = 10-23T22:00Z; Mon 2026-10-26 00:00 CET = 10-25T23:00Z.
    const saturday = utc('2026-10-23T22:00:00Z');
    const monday = utc('2026-10-25T23:00:00Z');
    expect(scheduledXpBoostAt(content, saturday)?.endsAtMs).toBe(monday);
    expect(monday - saturday).toBe(49 * HOUR);
    // Both occurrences of 02:30 on Sunday are inside the window.
    expect(scheduledXpBoostAt(content, utc('2026-10-25T00:30:00Z'))?.factor).toBe(2);
    expect(scheduledXpBoostAt(content, utc('2026-10-25T01:30:00Z'))?.factor).toBe(2);
  });

  it('ends at the right instant over the spring DST weekend (23 hour Sunday)', () => {
    const saturday = utc('2027-03-26T23:00:00Z'); // Sat 2027-03-27 00:00 CET
    const monday = utc('2027-03-28T22:00:00Z'); // Mon 2027-03-29 00:00 CEST
    expect(scheduledXpBoostAt(content, saturday)?.endsAtMs).toBe(monday);
    expect(monday - saturday).toBe(47 * HOUR);
  });

  it('wraps a window from Sunday evening over to Monday morning', () => {
    const wrap = events({
      xp_boost: {
        max_factor: 3,
        manual_max_hours: 72,
        windows: [
          {
            id: 'night',
            factor: 1.5,
            from: { day: 'sun', time: '22:00' },
            to: { day: 'mon', time: '02:00' },
          },
        ],
      },
    });
    // Sun 2026-12-27 22:00 CET = 21:00Z; Mon 02:00 CET = 01:00Z on 12-28.
    expect(scheduledXpBoostAt(wrap, utc('2026-12-27T20:59:00Z'))).toBeNull();
    expect(scheduledXpBoostAt(wrap, utc('2026-12-27T21:00:00Z'))?.endsAtMs).toBe(
      utc('2026-12-28T01:00:00Z'),
    );
    expect(scheduledXpBoostAt(wrap, utc('2026-12-28T00:30:00Z'))?.factor).toBe(1.5);
    expect(scheduledXpBoostAt(wrap, utc('2026-12-28T01:00:00Z'))).toBeNull();
  });

  it('picks the highest factor of overlapping windows (ties: first listed)', () => {
    const overlap = events({
      xp_boost: {
        max_factor: 3,
        manual_max_hours: 72,
        windows: [
          {
            id: 'weekend',
            factor: 2,
            from: { day: 'sat', time: '00:00' },
            to: { day: 'mon', time: '00:00' },
          },
          {
            id: 'evening',
            factor: 3,
            from: { day: 'sat', time: '18:00' },
            to: { day: 'sat', time: '22:00' },
          },
          {
            id: 'same',
            factor: 2,
            from: { day: 'sat', time: '00:00' },
            to: { day: 'sun', time: '00:00' },
          },
        ],
      },
    });
    expect(scheduledXpBoostAt(overlap, utc('2026-12-26T10:00:00Z'))?.windowId).toBe('weekend');
    expect(scheduledXpBoostAt(overlap, utc('2026-12-26T18:00:00Z'))).toEqual({
      windowId: 'evening',
      factor: 3,
      endsAtMs: utc('2026-12-26T21:00:00Z'),
    });
  });
});

describe('dueInvasions', () => {
  const content = events();
  // Sat 2026-12-26 19:00 CET = 18:00Z; Sun 2026-12-27 19:00 CET = 18:00Z.
  const saturdayStart = utc('2026-12-26T18:00:00Z');
  const sundayStart = utc('2026-12-27T18:00:00Z');

  it('is empty without content, without schedule and for an empty interval', () => {
    expect(dueInvasions(undefined, saturdayStart - MINUTE, saturdayStart)).toEqual([]);
    expect(
      dueInvasions(events({ schedule: { invasions: [] } }), saturdayStart - MINUTE, saturdayStart),
    ).toEqual([]);
    // Startup: from = to (missed starts are never replayed).
    expect(dueInvasions(content, saturdayStart, saturdayStart)).toEqual([]);
    expect(dueInvasions(content, saturdayStart + 1, saturdayStart)).toEqual([]);
  });

  it('fires once at the boundary (from exclusive, to inclusive)', () => {
    expect(dueInvasions(content, saturdayStart - 5000, saturdayStart)).toEqual([
      { eventId: 'event.ashen_raid', atMs: saturdayStart },
    ]);
    expect(dueInvasions(content, saturdayStart, saturdayStart + 5000)).toEqual([]);
    expect(dueInvasions(content, saturdayStart - 10_000, saturdayStart - 5000)).toEqual([]);
  });

  it('lists every start of a longer interval ascending, only on the scheduled days', () => {
    const friday = utc('2026-12-25T00:00:00Z');
    expect(dueInvasions(content, friday, friday + 4 * DAY)).toEqual([
      { eventId: 'event.ashen_raid', atMs: saturdayStart },
      { eventId: 'event.ashen_raid', atMs: sundayStart },
    ]);
    expect(dueInvasions(content, utc('2026-12-21T00:00:00Z'), utc('2026-12-25T23:00:00Z'))).toEqual(
      [],
    );
  });

  it('uses the summer offset', () => {
    // Sat 2026-07-04 19:00 CEST = 17:00Z.
    const start = utc('2026-07-04T17:00:00Z');
    expect(dueInvasions(content, start - MINUTE, start)).toEqual([
      { eventId: 'event.ashen_raid', atMs: start },
    ]);
  });

  it('skips a start in the spring gap and fires once in the autumn overlap', () => {
    const night = events({
      schedule: { invasions: [{ event: 'event.gate_drill', days: ['sun'], at: '02:30' }] },
    });
    expect(dueInvasions(night, utc('2027-03-27T12:00:00Z'), utc('2027-03-28T12:00:00Z'))).toEqual(
      [],
    );
    expect(dueInvasions(night, utc('2026-10-24T12:00:00Z'), utc('2026-10-25T12:00:00Z'))).toEqual([
      { eventId: 'event.gate_drill', atMs: utc('2026-10-25T00:30:00Z') },
    ]);
  });

  it('orders ties by schedule order and never replays more than 8 days', () => {
    const two = events({
      schedule: {
        invasions: [
          { event: 'event.ashen_raid', days: ['sat'], at: '19:00' },
          { event: 'event.gate_drill', days: ['sat'], at: '19:00' },
        ],
      },
    });
    expect(dueInvasions(two, saturdayStart - MINUTE, saturdayStart).map((d) => d.eventId)).toEqual([
      'event.ashen_raid',
      'event.gate_drill',
    ]);
    const due = dueInvasions(content, 0, sundayStart);
    expect(due.length).toBeLessThanOrEqual(3);
    expect(due.at(-1)?.atMs).toBe(sundayStart);
  });
});

describe('nextInvasion', () => {
  const content = events();

  it('is the next start within 8 days, or null', () => {
    expect(nextInvasion(content, utc('2026-12-22T12:00:00Z'))).toEqual({
      eventId: 'event.ashen_raid',
      atMs: utc('2026-12-26T18:00:00Z'),
    });
    expect(nextInvasion(content, utc('2026-12-26T18:00:00Z'))?.atMs).toBe(
      utc('2026-12-27T18:00:00Z'),
    );
    expect(nextInvasion(undefined, 0)).toBeNull();
    expect(nextInvasion(events({ schedule: { invasions: [] } }), 0)).toBeNull();
  });
});
