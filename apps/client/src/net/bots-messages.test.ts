import { describe, expect, it } from 'vitest';
import { gmBots, gmReport, loadStep, RUNNING } from '../admin/bots-fixture';
import { toGmBots, toGmBotsReports } from './bots-messages';
import { toServerPerf } from './perf-messages';

describe('gm_bots', () => {
  it('takes what the server sends, also without a service or a token', () => {
    const full = gmBots({
      life: {
        on: true,
        count: 15,
        hours: { from: 22, to: 6 },
        regions: ['meadow'],
        remainingMs: 5000,
        awake: false,
      },
      load: RUNNING,
      errors: [{ reason: 'lost', count: 2 }],
      moving: { to: 'in', etaMs: 60_000 },
    });
    expect(toGmBots(full)).toEqual(full);
    const bare = gmBots({
      enabled: false,
      service: { state: 'none', lastContactMs: null, version: null },
    });
    expect(toGmBots(bare)).toEqual(bare);
  });

  it.each([
    ['nothing', null],
    ['no service', { ...gmBots(), service: undefined }],
    [
      'an unknown state',
      gmBots({ service: { state: 'x' as never, lastContactMs: 1, version: null } }),
    ],
    [
      'hours that do not differ',
      { ...gmBots(), life: { ...gmBots().life, hours: { from: 5, to: 5 } } },
    ],
    ['a step out of the list', gmBots({ load: { ...RUNNING, step: 3 } })],
    ['a negative number', gmBots({ online: -1 })],
    ['a broken region', gmBots({ regions: [{ id: 'x' } as never] })],
  ])('refuses %s', (_, value) => expect(toGmBots(value)).toBeNull());
});

describe('gm_bots_reports', () => {
  it('takes whole reports, refuses broken ones', () => {
    const reports = [gmReport('a'), gmReport('b', { outcome: 'guard', steps: [] })];
    expect(toGmBotsReports({ reports })).toEqual({ reports });
    expect(toGmBotsReports({ reports: [gmReport('a', { outcome: 'x' as never })] })).toBeNull();
    expect(
      toGmBotsReports({ reports: [gmReport('a', { steps: [loadStep({ cpuPct: NaN })] })] }),
    ).toBeNull();
    expect(toGmBotsReports([])).toBeNull();
  });
});

describe('server_perf (M4.19)', () => {
  const old = { tickMs: 1, tickMaxMs: 2, budgetMs: 100, players: 3, mobs: 4 };
  it('has the process and the bots, or neither from an older server', () => {
    expect(toServerPerf(old)).toEqual(old);
    expect(toServerPerf({ ...old, cpuPct: 34, rssMb: 300, bots: 50 })).toEqual({
      ...old,
      cpuPct: 34,
      rssMb: 300,
      bots: 50,
    });
    expect(toServerPerf({ ...old, cpuPct: 'x', rssMb: 300 })).toEqual(old);
  });
});
