import { GmCommandSchema } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  clockText,
  leftText,
  LIFE_ENDS,
  lifeCommand,
  lifeDraftOf,
  lifeOffCommand,
  lifeStateText,
  LOAD_MINUTES,
  loadCommand,
  movingText,
  nothingForBeginners,
  onTheWay,
  REPORT_COLUMNS,
  reportCells,
  reportText,
  reportVerdict,
  sameLife,
  serviceText,
} from './admin-bots';
import { gmBots, gmReport, loadStep, RUNNING } from './bots-fixture';

const t = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}(${Object.values(params).join('|')})` : key;
const LIFE = {
  on: true,
  count: 20,
  hours: { from: 9, to: 22 },
  regions: ['meadow'],
  remainingMs: 90_500,
  awake: true,
};

describe('the wish „Oživení“', () => {
  it('starts with a modest offer and then with what is set', () => {
    expect(lifeDraftOf(gmBots())).toMatchObject({ count: '15', allDay: false, from: 8, to: 23 });
    const draft = lifeDraftOf(gmBots({ life: LIFE }));
    expect(draft).toEqual({
      count: '20',
      allDay: false,
      from: 9,
      to: 22,
      regions: ['meadow'],
      end: 'keep',
    });
    expect(lifeDraftOf(gmBots({ life: { ...LIFE, on: false, hours: null } }))).toMatchObject({
      allDay: true,
      end: null,
    });
  });

  it('is sent whole; an end that already runs goes on', () => {
    const status = gmBots({ life: LIFE });
    const draft = lifeDraftOf(status);
    const sent = lifeCommand({ ...draft, count: ' 30 ' }, status, true);
    expect(sent).toEqual({
      ok: true,
      payload: {
        cmd: 'bots_life',
        on: true,
        count: 30,
        hours: { from: 9, to: 22 },
        regions: ['meadow'],
        minutes: 2,
      },
    });
    for (const end of [...LIFE_ENDS, null]) {
      const result = lifeCommand({ ...draft, end, allDay: true }, status, true);
      expect(result.ok && GmCommandSchema.safeParse(result.payload).success).toBe(true);
    }
    expect(GmCommandSchema.safeParse(lifeOffCommand(status)).data).toMatchObject({
      on: false,
      count: 20,
      minutes: null,
    });
    expect(GmCommandSchema.safeParse(lifeOffCommand(gmBots())).success).toBe(true);
  });

  it('refuses numbers and hours the server would', () => {
    const status = gmBots();
    const draft = lifeDraftOf(status);
    for (const count of ['', '0', '51', '1.5', 'x']) {
      expect(lifeCommand({ ...draft, count }, status, true).ok).toBe(false);
    }
    expect(lifeCommand({ ...draft, from: 8, to: 8 }, status, true)).toEqual({
      ok: false,
      error: { key: 'ui.admin.bots.hours_same' },
    });
  });

  it('knows whether something was changed', () => {
    const draft = lifeDraftOf(gmBots({ life: LIFE }));
    expect(sameLife(draft, { ...draft })).toBe(true);
    expect(sameLife({ ...draft, regions: ['meadow', 'marsh'] }, draft)).toBe(false);
    expect(sameLife({ ...draft, end: 60 }, draft)).toBe(false);
    // The hours do not matter all day long.
    expect(sameLife({ ...draft, allDay: true, from: 1 }, { ...draft, allDay: true })).toBe(true);
  });

  it('knows when the chosen regions have nothing for beginners', () => {
    const status = gmBots();
    expect(nothingForBeginners(status, [])).toBe(false);
    expect(nothingForBeginners(status, ['meadow', 'marsh'])).toBe(false);
    expect(nothingForBeginners(status, ['marsh'])).toBe(true);
  });

  it('says what it does now', () => {
    const of = (over: Parameters<typeof gmBots>[0]) => lifeStateText(gmBots(over)).key;
    expect(of({})).toBe('ui.admin.bots.life_off');
    expect(of({ life: LIFE })).toBe('ui.admin.bots.life_on');
    expect(of({ life: { ...LIFE, awake: false } })).toBe('ui.admin.bots.life_asleep');
    expect(of({ life: LIFE, load: RUNNING })).toBe('ui.admin.bots.life_covered');
  });
});

it('says that the bots come one by one, and counts those who still have to', () => {
  const coming = gmBots({ wanted: 25, online: 20, moving: { to: 'in', etaMs: 112_500 } });
  expect(movingText(coming)).toEqual({
    key: 'ui.admin.bots.life_moving_in',
    params: { minutes: 2 },
  });
  expect(onTheWay(coming)).toBe(5);
  const leaving = gmBots({ wanted: 5, online: 20, moving: { to: 'out', etaMs: 240_000 } });
  expect(movingText(leaving)?.key).toBe('ui.admin.bots.life_moving_out');
  expect(onTheWay(leaving)).toBe(0);
  // A load test: only those at the door.
  expect(onTheWay(gmBots({ wanted: 50, online: 20, joining: 6 }))).toBe(6);
  expect(movingText(gmBots())).toBeNull();
});

it('the test: only what the protocol takes', () => {
  for (const minutes of LOAD_MINUTES) {
    expect(GmCommandSchema.safeParse(loadCommand('50', minutes)).success).toBe(true);
  }
  expect(loadCommand('1', 15)).toBeNull();
  expect(loadCommand('51', 15)).toBeNull();
});

it('times and the state of the service', () => {
  expect([0, 4_100, 95_000, 3_723_000].map(clockText)).toEqual(['0:00', '0:05', '1:35', '1:02:03']);
  expect(leftText(((2 * 24 + 3) * 60 + 5) * 60_000).params).toEqual({
    days: 2,
    hours: 3,
    minutes: 5,
  });
  const service = { state: 'silent' as const, lastContactMs: 61_400, version: '1' };
  expect(serviceText({ service })).toEqual({
    text: { key: 'ui.admin.bots.service_silent', params: { seconds: 61 } },
    tone: 'active',
  });
});

describe('the report', () => {
  it('has a cell for every column and marks ticks near and over the limit', () => {
    const cells = reportCells(loadStep(), 100, t);
    expect(cells.map(({ column }) => column)).toEqual([...REPORT_COLUMNS]);
    expect(cells.filter(({ bad }) => bad).map(({ column, bad }) => `${column} ${bad}`)).toEqual([
      'p99 near',
      'max over',
      'errors near',
    ]);
  });

  it('says in words whether the server coped', () => {
    const all = { joined: 50 };
    const of = (tickP99Ms: number, over = {}) =>
      reportVerdict(gmReport('a', { steps: [loadStep({ ...all, tickP99Ms })], ...over }), t);
    const step = 'ui.admin.bots.step_gathered(50)';
    expect(of(20.7)).toBe(`ui.admin.bots.verdict_reserve(${step}|21)`);
    expect(of(60)).toBe(`ui.admin.bots.verdict_enough(${step}|60)`);
    expect(of(85)).toBe(`ui.admin.bots.verdict_near(${step}|85)`);
    expect(of(140)).toBe(`ui.admin.bots.verdict_over(${step}|140)`);
    const alone = [loadStep({ place: 'none', count: 0, joined: 0, tickP99Ms: 160 })];
    expect(of(0, { outcome: 'guard', steps: alone })).toBe('ui.admin.bots.verdict_alone');
    expect(of(30, { outcome: 'guard' })).toBe(`ui.admin.bots.verdict_over(${step}|30)`);
  });

  it('speaks about the hardest step, and says what makes the answer weaker', () => {
    const steps = [
      loadStep({ place: 'none', count: 0, joined: 0, tickP99Ms: 30 }),
      loadStep({ count: 25, joined: 19, tickP99Ms: 12 }),
    ];
    expect(reportVerdict(gmReport('a', { outcome: 'stopped', steps }), t)).toBe(
      [
        'ui.admin.bots.verdict_reserve(ui.admin.bots.step_gathered(25)|12)',
        'ui.admin.bots.verdict_joined(19|25)',
        'ui.admin.bots.verdict_early(50)',
      ].join(' '),
    );
    const nothing = 'ui.admin.bots.verdict_nothing';
    expect(reportVerdict(gmReport('a', { outcome: 'stopped', steps: [] }), t)).toBe(nothing);
    expect(reportVerdict(gmReport('a', { outcome: 'closed', steps: steps.slice(0, 1) }), t)).toBe(
      nothing,
    );
  });

  it('as text: lines with tabs, no names', () => {
    const text = reportText(gmReport('a', { steps: [loadStep(), loadStep({ errors: 0 })] }), t);
    const lines = text.split('\n');
    expect(lines).toHaveLength(8);
    expect(lines[2]).toBe(reportVerdict(gmReport('a'), t));
    for (const line of lines.slice(5)) {
      expect(line.split('\t')).toHaveLength(REPORT_COLUMNS.length);
    }
    expect(text).toContain('20261224.0900');
    expect(text).not.toContain('Vlasta');
  });
});
