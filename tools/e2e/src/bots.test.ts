import type { BotsLoadStep, GmBotsReport } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { reportProblems } from './bots';

const step = (more: Partial<BotsLoadStep> = {}): BotsLoadStep => ({
  place: 'gathered',
  count: 6,
  joined: 6,
  players: 1,
  seconds: 40,
  tickMeanMs: 2,
  tickP95Ms: 4,
  tickP99Ms: 6,
  tickMaxMs: 9,
  cpuPct: 20,
  rssMb: 200,
  loopP99Ms: 12,
  loopMaxMs: 20,
  msgsInPerS: 5,
  errors: 0,
  ...more,
});
const report = (steps: BotsLoadStep[], more: Partial<GmBotsReport> = {}): GmBotsReport => ({
  id: 'r',
  startedAt: 0,
  endedAt: 1,
  startedBy: 'gm:A',
  outcome: 'finished',
  serverVersion: 'v',
  budgetMs: 100,
  count: 6,
  minutes: 5,
  steps,
  ...more,
});

describe('report of a load test', () => {
  it('accepts a sensible one', () => {
    const none = step({ place: 'none', count: 0, joined: 0, msgsInPerS: 0 });
    expect(reportProblems(report([none, step(), step()]), 6)).toEqual([]);
  });

  it('names everything that is wrong', () => {
    const steps = [
      step({ joined: 5 }),
      step({ tickP95Ms: 7 }),
      step({ cpuPct: 0 }),
      step({ errors: 2, seconds: 0 }),
    ];
    expect(reportProblems(report(steps, { outcome: 'guard' }), 10)).toHaveLength(7);
    expect(reportProblems(report([]), 6)).toEqual(['0 steps']);
  });
});
