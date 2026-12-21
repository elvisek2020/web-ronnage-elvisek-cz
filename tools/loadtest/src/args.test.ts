import { describe, expect, it } from 'vitest';
import { LOADTEST_DEFAULTS, LoadtestArgsError, parseLoadtestArgs } from './args';

describe('parseLoadtestArgs', () => {
  it('applies the defaults of M2.md §8.2', () => {
    expect(parseLoadtestArgs([])).toEqual({
      bots: 50,
      durationS: 120,
      baseUrl: 'http://127.0.0.1:8080',
      rampMs: 600,
      wanderRadiusM: 60,
      bundle: 'content/dist/content.bundle.json',
      prefix: 'bot',
      assertAoi: false,
      attack: false,
      mailSinkUrl: 'http://127.0.0.1:8025',
      json: false,
      help: false,
    });
    expect(LOADTEST_DEFAULTS.bots).toBe(50);
  });

  it('parses every option and drops the "--" pnpm forwards', () => {
    expect(
      parseLoadtestArgs([
        '--',
        '--bots',
        '3',
        '--duration=10',
        '--base-url',
        'http://127.0.0.1:5173/',
        '--ramp-ms',
        '0',
        '--wander-radius',
        '12.5',
        '--bundle',
        '/tmp/b.json',
        '--prefix',
        'load-a1',
        '--metrics-url',
        'http://127.0.0.1:9464/metrics',
        '--max-tick-p99-ms',
        '30',
        '--assert-aoi',
        '--attack',
        '--mail-sink-url',
        'http://127.0.0.1:18025/',
        '--json',
      ]),
    ).toEqual({
      bots: 3,
      durationS: 10,
      baseUrl: 'http://127.0.0.1:5173',
      rampMs: 0,
      wanderRadiusM: 12.5,
      bundle: '/tmp/b.json',
      prefix: 'load-a1',
      metricsUrl: 'http://127.0.0.1:9464/metrics',
      maxTickP99Ms: 30,
      assertAoi: true,
      attack: true,
      mailSinkUrl: 'http://127.0.0.1:18025',
      json: true,
      help: false,
    });
  });

  it('takes --mail-sink-url from the flag, then RONNAGE_LOADTEST_MAIL_SINK_URL, then the default', () => {
    const env = { RONNAGE_LOADTEST_MAIL_SINK_URL: 'http://sink.test:8025' };
    expect(parseLoadtestArgs([], env).mailSinkUrl).toBe('http://sink.test:8025');
    expect(parseLoadtestArgs(['--mail-sink-url', 'http://other:1'], env).mailSinkUrl).toBe(
      'http://other:1',
    );
    expect(parseLoadtestArgs([], { RONNAGE_LOADTEST_MAIL_SINK_URL: ' ' }).mailSinkUrl).toBe(
      'http://127.0.0.1:8025',
    );
    expect(() => parseLoadtestArgs([], { RONNAGE_LOADTEST_MAIL_SINK_URL: 'smtp://x' })).toThrow(
      LoadtestArgsError,
    );
  });

  it.each([
    [['--bots', '0']],
    [['--bots', '1000']],
    [['--bots', '2.5']],
    [['--duration', '0']],
    [['--duration', 'x']],
    [['--ramp-ms', '-1']],
    [['--wander-radius', '0']],
    [['--wander-radius', 'far']],
    [['--base-url', 'ftp://host']],
    [['--base-url', 'not a url']],
    [['--metrics-url', 'nope']],
    [['--mail-sink-url', 'nope']],
    [['--max-tick-p99-ms', '30']], // needs --metrics-url
    [['--metrics-url', 'http://x/metrics', '--max-tick-p99-ms', '-5']],
    [['--prefix', 'Bot']],
    [['--prefix', '-bot']],
    [['--prefix', 'a'.repeat(33)]],
    [['--bundle', ' ']],
    [['--bots', '50', '--ramp-ms', '600', '--duration', '29']], // last start at 29.4 s
    [['--unknown']],
    [['positional']],
  ])('rejects %j', (argv) => {
    expect(() => parseLoadtestArgs(argv)).toThrow(LoadtestArgsError);
  });

  it('accepts a duration just past the ramp', () => {
    expect(
      parseLoadtestArgs(['--bots', '50', '--ramp-ms', '600', '--duration', '30']).durationS,
    ).toBe(30);
  });
});
