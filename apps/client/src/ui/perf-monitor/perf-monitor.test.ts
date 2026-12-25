import { BUG_REPORT_LIMITS, type ServerPerfMessage } from '@ronnage/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageParams } from '../../i18n/translator';
import { byClass, findAll, installFakeDocument, type FakeElement } from '../admin/test-dom';
import { watchBackground } from './background';
import { createWorldMonitor } from './world-monitor';
import { browserName } from './browser-name';
import { FRAME_WINDOW, type PerfPlace, type PerfSnapshot } from './contracts';
import { createPerfMonitor, type PerfView } from './monitor';
import { perfLines, perfText } from './perf-text';
import { FrameRecorder, PingRecorder } from './recorder';

const t = (key: string, params?: MessageParams) =>
  params && Object.keys(params).length > 0 ? `${key}(${Object.values(params).join('|')})` : key;

describe('FrameRecorder', () => {
  const run = (gaps: readonly number[], script = 2) => {
    const recorder = new FrameRecorder();
    let now = 100;
    recorder.frame(now, script);
    for (const gap of gaps) recorder.frame((now += gap), script);
    return recorder;
  };

  it('needs half a second before it says anything', () => {
    expect(new FrameRecorder().read()).toBeNull();
    expect(run(Array<number>(20).fill(16)).read()).toBeNull();
    expect(run(Array<number>(40).fill(16)).read()).not.toBeNull();
  });

  it('gives the rate of the last second, the worst 1 % and the share of the script', () => {
    // 6 of 600 frames took 50 ms; the last second was smooth.
    const slow = (i: number) => i < 500 && i % 84 === 5;
    const gaps = Array.from({ length: FRAME_WINDOW }, (_, i) => (slow(i) ? 50 : 10));
    const stats = run(gaps).read();
    expect(stats?.fps).toBeCloseTo(100, 0);
    expect(stats?.worstFps).toBeCloseTo(20, 5);
    expect(run(Array<number>(100).fill(10)).read()).toMatchObject({
      frameMs: 10,
      scriptShare: 0.2,
    });
  });

  it('forgets what left the window', () => {
    const smooth = Array<number>(FRAME_WINDOW).fill(10);
    expect(run([500, 500, ...smooth]).read()?.worstFps).toBeCloseTo(100, 5);
    expect(run([...smooth.slice(2), 500, 500]).read()?.worstFps).toBeLessThan(6);
  });

  it('a hidden tab is no slow frame', () => {
    expect(run([...Array<number>(100).fill(10), 5000]).read()).toBeNull();
    const after = run([...Array<number>(100).fill(10), 5000, ...Array<number>(100).fill(20)]);
    expect(after.read()).toMatchObject({ frameMs: 20 });
    expect(after.read()?.worstFps).toBeCloseTo(50, 5);
  });

  it('the same time twice is one frame', () => {
    const recorder = run(Array<number>(100).fill(10));
    recorder.frame(100 + 1000, 1);
    expect(recorder.read()?.frameMs).toBe(10);
  });
});

describe('PingRecorder', () => {
  it('median of the last five, jitter of the last ten', () => {
    const pings = new PingRecorder();
    expect(pings.read()).toBeNull();
    pings.add(-1);
    pings.add(Number.NaN);
    pings.add(40);
    expect(pings.read()).toEqual({ ms: 40, jitterMs: 0 });
    for (const ms of [20, 30, 200, 30]) pings.add(ms);
    expect(pings.read()).toEqual({ ms: 30, jitterMs: (20 + 10 + 170 + 170) / 4 });
    for (let i = 0; i < 10; i += 1) pings.add(25);
    expect(pings.read()).toEqual({ ms: 25, jitterMs: 0 });
  });
});

const TICK: ServerPerfMessage = {
  tickMs: 2.1,
  tickMaxMs: 8,
  budgetMs: 100,
  players: 9,
  mobs: 5,
  cpuPct: 34.4,
  rssMb: 312,
  bots: 50,
};
const SNAPSHOT: PerfSnapshot = {
  frame: { fps: 59.6, worstFps: 41.2, frameMs: 16.7, scriptShare: 0.344 },
  render: {
    drawCalls: 412,
    triangles: 830_400,
    textures: 96,
    width: 2560,
    height: 1440,
    quality: 'high',
  },
  ping: { ms: 23.4, jitterMs: 1.6 },
  server: TICK,
  around: { players: 3, mobs: 12, people: 4 },
};
const NOTHING: PerfSnapshot = { frame: null, render: null, ping: null, server: null, around: null };
const PLACE: PerfPlace = {
  at: '23. 12. 2026 14:30:00',
  version: '20261223.1230',
  zone: 'zone.greenhollow',
  position: { x: 60.04, z: 140 },
  browser: 'Safari 26.4, macOS',
  viewport: { width: 1728, height: 1117, pixelRatio: 2 },
};

describe('the texts', () => {
  it('rounds and says „unknown“ for what is not known', () => {
    const lines = perfLines(SNAPSHOT, false, t);
    expect(lines.map(({ id }) => id)).toEqual([
      'fps',
      'frame',
      'ping',
      'draw',
      'picture',
      'around',
    ]);
    expect(lines[0]?.values).toEqual(['ui.monitor.fps_value(60)', 'ui.monitor.worst(41)']);
    expect(lines[1]?.values[1]).toBe('ui.monitor.script(0.34)');
    expect(lines[3]?.values[1]).toBe('ui.monitor.triangles(830)');
    for (const { values } of perfLines(NOTHING, true, t)) {
      expect(values).toEqual(['ui.monitor.unknown']);
    }
  });

  it('marks only the number that is a problem', () => {
    const bad = (snapshot: PerfSnapshot) =>
      perfLines(snapshot, true, t).flatMap((line) => (line.bad ? [`${line.id}:${line.bad}`] : []));
    expect(bad(SNAPSHOT)).toEqual([]);
    expect(bad(NOTHING)).toEqual([]);
    const frame = { fps: 60, worstFps: 12, frameMs: 16.7, scriptShare: 0.3 };
    const slow = { ...SNAPSHOT, frame, ping: { ms: 180, jitterMs: 2 } };
    expect(bad({ ...slow, server: { ...TICK, tickMaxMs: 85 } })).toEqual([
      'fps:more',
      'ping:main',
      'tick:more',
    ]);
    expect(bad({ ...SNAPSHOT, server: { ...TICK, tickMs: 82 } })).toEqual(['tick:main']);
    expect(bad({ ...SNAPSHOT, server: { ...TICK, cpuPct: 91 } })).toEqual(['server:main']);
  });

  it('only staff has the server tick', () => {
    expect(perfText(SNAPSHOT, PLACE, false, t)).not.toContain('tick');
    expect(perfText(SNAPSHOT, PLACE, true, t)).toContain('ui.monitor.tick_max(8|100)');
  });

  it('counts bots apart: around the character and of the whole zone (M4.19)', () => {
    const around = { players: 1, mobs: 2, people: 0, bots: 25 };
    const lines = perfLines({ ...SNAPSHOT, around }, true, t);
    const valuesOf = (id: string) => lines.find((line) => line.id === id)?.values;
    expect(valuesOf('around')).toEqual([
      'ui.monitor.around_value(1|2|0)',
      'ui.monitor.server_bots(25)',
    ]);
    expect(valuesOf('server')?.[1]).toBe('ui.monitor.server_bots(50)');
    const { cpuPct: _cpu, ...old } = TICK;
    expect(perfLines({ ...SNAPSHOT, server: old }, true, t).at(-1)?.values).toEqual([
      'ui.monitor.unknown',
    ]);
  });

  it('the copied text has the place, the version and the browser and fits a report', () => {
    const text = perfText(SNAPSHOT, PLACE, true, t);
    expect(text.split('\n').slice(0, 4)).toEqual([
      'RonnAge 20261223.1230, 23. 12. 2026 14:30:00',
      'ui.monitor.place: zone.greenhollow, 60.0 / 140.0',
      'ui.monitor.browser: Safari 26.4, macOS',
      'ui.monitor.window: 1728 × 1117 @ 2',
    ]);
    const long = perfText(SNAPSHOT, { ...PLACE, browser: 'x'.repeat(5000) }, true, t);
    expect([...long]).toHaveLength(BUG_REPORT_LIMITS.performanceMaxLength);
  });

  it('a tablet has one line more, a computer never (M6.7)', () => {
    const tablet = {
      touchPoints: 5,
      ownWindow: true,
      scale: 0.75,
      picturesLost: 1,
      backgroundS: 600,
    };
    const lines = (more: Partial<PerfPlace>) =>
      perfText(SNAPSHOT, { ...PLACE, ...more }, false, t).split('\n');
    const computer = lines({});
    const line = [
      'ui.touch.measured: ui.touch.measured_points(5)',
      'ui.touch.measured_icon',
      'ui.touch.measured_scale(0.75)',
      'ui.touch.measured_lost(1)',
      'ui.touch.measured_background(600)',
    ].join(', ');
    expect(lines({ tablet })).toEqual([...computer.slice(0, 4), line, ...computer.slice(4)]);
    expect(lines({ tablet: { ...tablet, ownWindow: false, scale: null } })[4]).toContain(
      'measured_tab, ui.touch.measured_lost',
    );
  });
});

it('watchBackground keeps the longest time away, by the clock of the day', () => {
  let nowMs = 1_000_000;
  let tell = () => undefined as void;
  const page = {
    hidden: false,
    addEventListener: (_type: string, listener: () => void) => void (tell = listener),
  };
  const background = watchBackground(page as unknown as Document, () => nowMs);
  const away = (ms: number) => {
    for (const hidden of [true, false]) {
      page.hidden = hidden;
      tell();
      nowMs += ms;
    }
  };
  expect(background.longestS()).toBe(0);
  away(600_400);
  away(20_000);
  expect(background.longestS()).toBe(600);
});

it('a page without a finger keeps nothing of an old visit for the first one (M6.7)', async () => {
  installFakeDocument();
  const waiting = new Set<unknown>();
  const mode = await import('../../input/touch-mode');
  vi.spyOn(mode, 'whenTouch').mockImplementation((run) => {
    waiting.add(run);
    return () => undefined;
  });
  const options = { t, view: null, hud: { mountMonitor: () => undefined } };
  for (let visits = 0; visits < 3; visits++)
    createWorldMonitor(options as unknown as Parameters<typeof createWorldMonitor>[0]);
  vi.restoreAllMocks();
  expect(waiting.size).toBe(1);
});

describe('browserName', () => {
  const mac =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
  it.each([
    [`${mac} Version/26.4 Safari/605.1.15`, 'Safari 26.4, macOS'],
    [`${mac} Chrome/150.0.0.0 Safari/537.36`, 'Chrome 150, macOS'],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/150.0.0.0 Safari/537.36 Edg/150.0.0.0',
      'Edge 150, Windows',
    ],
    [`${mac} RonnAge/1.0.0 Chrome/150.0.1.2 Safari/537.36`, 'ui.monitor.app(1.0.0|150), macOS'],
    ['curl/8', '?, ?'],
  ])('%s', (userAgent, name) => expect(browserName(userAgent, t)).toBe(name));
});

describe('createPerfMonitor', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installFakeDocument();
  });
  afterEach(() => void vi.useRealTimers());

  function setup({ staff = false, copied = true } = {}) {
    let meter: Parameters<PerfView['setFrameMeter']>[0] = null;
    const stats = vi.fn(() => ({
      drawCalls: 412,
      triangles: 830_000,
      textures: 96,
      width: 2560,
      height: 1440,
    }));
    const ping = vi.fn((answer: (ms: number) => void) => answer(23));
    const notices: string[] = [];
    const copy = vi.fn((_text: string) => Promise.resolve(copied));
    const role = { staff };
    const monitor = createPerfMonitor({
      t,
      view: { setFrameMeter: (next) => (meter = next), renderStats: stats },
      quality: () => 'medium',
      ping,
      around: () => ({ players: 0, mobs: 7, people: 2 }),
      staff: () => role.staff,
      place: () => PLACE,
      notice: (key) => notices.push(key),
      copy,
      now: () => Date.now(),
    });
    const element = monitor.element as unknown as FakeElement;
    return {
      monitor,
      element,
      stats,
      ping,
      copy,
      notices,
      role,
      measuring: () => meter !== null,
      frame: (now: number, script: number) => meter?.(now, script),
      text: () => findAll(element, byClass('perf__main')).map((node) => node.textContent),
      copyButton: () => findAll(element, byClass('perf__copy'))[0],
    };
  }

  it('while it is off nothing is measured, asked or drawn', () => {
    const s = setup();
    vi.advanceTimersByTime(10_000);
    expect(s.element.hidden).toBe(true);
    expect(s.measuring()).toBe(false);
    expect(s.stats).not.toHaveBeenCalled();
    expect(s.ping).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(s.monitor.text()).toBeNull();
  });

  it('on: the whole panel once a second, off again leaves nothing running', () => {
    const s = setup();
    s.monitor.setOn(true);
    s.monitor.setOn(true);
    expect(s.element.hidden).toBe(false);
    expect(vi.getTimerCount()).toBe(2);
    for (let i = 0; i <= 100; i += 1) s.frame(i * 10, 2);
    expect(s.text()[0]).toBe('ui.monitor.unknown');
    vi.advanceTimersByTime(1000);
    expect(s.text()).toEqual([
      'ui.monitor.fps_value(100)',
      'ui.monitor.frame_value(10)',
      'ui.monitor.ping_value(23)',
      'ui.monitor.picture_value(2560|1440)',
      'ui.monitor.draw_value(412)',
      'ui.monitor.around_value(0|7|2)',
      '',
      '',
    ]);
    expect(s.monitor.text()).toContain('ui.monitor.fps_value(100)');
    s.monitor.destroy();
    expect(vi.getTimerCount()).toBe(0);
    expect(s.measuring()).toBe(false);
  });

  it('the tick is for staff only, and an old one is not shown', () => {
    const s = setup({ staff: true });
    s.monitor.setOn(true);
    s.monitor.serverPerf(TICK);
    vi.advanceTimersByTime(1000);
    expect(s.element.dataset.staff).toBe('on');
    expect(s.text().at(-2)).toBe('ui.monitor.tick_value(2.1)');
    expect(s.text().at(-1)).toBe('ui.monitor.server_value(34|312)'); // M4.19
    vi.advanceTimersByTime(6000);
    expect(s.text().at(-1)).toBe('ui.monitor.unknown');
    s.role.staff = false;
    vi.advanceTimersByTime(1000);
    expect(s.element.dataset.staff).toBe('off');
  });

  it.each([
    [true, 'ui.monitor.copied'],
    [false, 'ui.monitor.copy_failed'],
  ])('copies the text and says how it went (%s)', async (copied, notice) => {
    const s = setup({ copied });
    s.monitor.setOn(true);
    s.copyButton()?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.copy).toHaveBeenCalledWith(expect.stringContaining('Safari 26.4'));
    expect(s.notices).toEqual([notice]);
  });
});
