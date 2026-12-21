import { describe, expect, it } from 'vitest';
import {
  distribution,
  formatSummary,
  median,
  summarize,
  verdict,
  type BotReport,
  type VisibilitySample,
} from './summary';

function report(overrides: Partial<BotReport> = {}): BotReport {
  return {
    label: 'bot-001',
    joined: true,
    walk: { sent: 10, paths: 8, partial: 1, rejected: { too_far: 1, detour: 1 }, unanswered: 0 },
    combat: {
      attacks: 2,
      started: 2,
      stopped: 1,
      kills: 1,
      deaths: 1,
      respawns: 1,
      rejected: { target_dead: 1 },
    },
    errors: {},
    drops: 0,
    unexpectedLeave: false,
    ...overrides,
  };
}

const sample = (visible: number, total: number, steady = true): VisibilitySample => ({
  visible,
  total,
  steady,
});

describe('median / distribution', () => {
  it('handles odd, even and empty inputs', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
    expect(distribution([5, 1, 9])).toEqual({ samples: 3, min: 1, median: 5, max: 9 });
    expect(distribution([])).toEqual({ samples: 0, min: null, median: null, max: null });
  });
});

describe('summarize', () => {
  it('adds up the bots and uses steady samples only', () => {
    const summary = summarize(
      [
        report(),
        report({
          walk: { sent: 5, paths: 4, partial: 0, rejected: { busy: 1 }, unanswered: 1 },
          drops: 1,
        }),
        report({
          joined: false,
          failure: 'login: 429 rate_limited',
          walk: { sent: 0, paths: 0, partial: 0, rejected: {}, unanswered: 0 },
        }),
        report({ errors: { '4002': 1 }, unexpectedLeave: true }),
      ],
      [sample(50, 50, false), sample(10, 50), sample(20, 50), sample(30, 50)],
      { tickP99Ms: 4.2, durationS: 60 },
    );
    expect(summary).toMatchObject({
      bots: 4,
      joined: 3,
      failed: 1,
      failures: { 'login: 429 rate_limited': 1 },
      moves: {
        sent: 25,
        paths: 20,
        partial: 2,
        rejected: { too_far: 2, detour: 2, busy: 1 },
        unanswered: 1,
      },
      combat: { attacks: 8, kills: 4, deaths: 4, respawns: 4, rejected: { target_dead: 4 } },
      errors: { '4002': 1 },
      drops: 1,
      unexpectedLeaves: 1,
      visible: { samples: 3, min: 10, median: 20, max: 30 },
      total: { samples: 3, median: 50 },
      tickP99Ms: 4.2,
    });
    expect(summary).not.toHaveProperty('metricsError');
  });
});

describe('verdict', () => {
  const clean = () =>
    summarize([report(), report()], [sample(2, 10), sample(4, 10), sample(10, 10)], {
      tickP99Ms: 12,
      durationS: 60,
    });

  it('passes a clean run with the optional assertions', () => {
    expect(verdict(clean(), { assertAoi: true, maxTickP99Ms: 30 })).toEqual([]);
  });

  it('fails on join failures, errors, drops and unexpected leaves', () => {
    const summary = summarize(
      [
        report({ joined: false, failure: 'x' }),
        report({ errors: { '4006': 2 }, drops: 1, unexpectedLeave: true }),
      ],
      [],
      { tickP99Ms: null, durationS: 1 },
    );
    expect(verdict(summary, { assertAoi: false })).toEqual([
      '1/2 bots did not join',
      '2 error message(s) from the server',
      '1 connection drop(s)',
      '1 unexpected leave(s)',
    ]);
  });

  it('checks AOI: median visible must be below the median total', () => {
    const crowded = summarize([report()], [sample(10, 10), sample(10, 10)], {
      tickP99Ms: null,
      durationS: 1,
    });
    expect(verdict(crowded, { assertAoi: true })).toEqual([
      'AOI: median visible 10 is not below the median total 10',
    ]);
    const empty = summarize([report()], [sample(1, 10, false)], { tickP99Ms: null, durationS: 1 });
    expect(verdict(empty, { assertAoi: true })[0]).toMatch(/no visibility samples/);
    expect(verdict(crowded, { assertAoi: false })).toEqual([]);
  });

  it('checks the tick p99 bound', () => {
    expect(verdict(clean(), { assertAoi: false, maxTickP99Ms: 10 })).toEqual([
      'tick p99 12.0 ms > 10 ms',
    ]);
    const missing = summarize([report()], [], {
      tickP99Ms: null,
      metricsError: 'HTTP 404',
      durationS: 1,
    });
    expect(verdict(missing, { assertAoi: false, maxTickP99Ms: 10 })).toEqual([
      'tick p99 unavailable (HTTP 404)',
    ]);
  });
});

describe('formatSummary', () => {
  it('prints counts, the AOI distribution and the p99', () => {
    const lines = formatSummary(
      summarize([report()], [sample(3, 9), sample(5, 9)], { tickP99Ms: 3.456, durationS: 61.23 }),
    );
    expect(lines).toEqual([
      'bots: 1/1 joined',
      'moves: 10 sent, 8 paths (1 partial), 2 rejected (detour 1, too_far 1), detour 1, 0 unanswered',
      'combat: 2 attacks (2 started), 1 kills, 1 deaths, 1 respawns, rejected target_dead 1',
      'errors: none; drops 0; unexpected leaves 0',
      'visible players per bot: min 3 / median 4 / max 5 vs. total min 9 / median 9 / max 9 (2 samples after the ramp)',
      'tick p99: 3.46 ms',
      'duration: 61.2 s',
    ]);
  });
});
