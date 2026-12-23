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
      loot: false,
      autoLootShare: 1,
      runShare: 0.5,
      steerShare: 0,
      lagMs: 0,
      maxDesyncM: 0.5,
      chatPerMinute: 0,
      skillShare: 0,
      shopShare: 0,
      questShare: 0,
      spread: false,
      far: false,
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
        '--loot',
        '--auto-loot',
        '0.25',
        '--run',
        '1',
        '--steer',
        '0.5',
        '--lag',
        '150',
        '--max-desync-m',
        '0.25',
        '--chat',
        '4',
        '--skills',
        '0.5',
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
      loot: true,
      autoLootShare: 0.25,
      runShare: 1,
      steerShare: 0.5,
      lagMs: 150,
      maxDesyncM: 0.25,
      chatPerMinute: 4,
      skillShare: 0.5,
      shopShare: 0,
      questShare: 0,
      spread: false,
      far: false,
      mailSinkUrl: 'http://127.0.0.1:18025',
      json: true,
      help: false,
    });
  });

  it('validates --skills as a share and requires --attack (M7)', () => {
    expect(parseLoadtestArgs(['--attack', '--skills', '1']).skillShare).toBe(1);
    expect(parseLoadtestArgs(['--skills', '0']).skillShare).toBe(0);
    expect(() => parseLoadtestArgs(['--skills', '0.5'])).toThrow(/needs --attack/);
    expect(() => parseLoadtestArgs(['--attack', '--skills', '1.5'])).toThrow(LoadtestArgsError);
    expect(() => parseLoadtestArgs(['--attack', '--skills', 'x'])).toThrow(/--skills/);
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
    [['--run', '1.5']],
    [['--run', '-0.1']],
    [['--run', 'half']],
    [['--run', '']],
    [['--steer', '2']],
    [['--steer', '-1']],
    [['--steer', 'all']],
    [['--lag', '1001']],
    [['--lag', '-5']],
    [['--lag', '7.5']],
    [['--max-desync-m', '0']],
    [['--max-desync-m', 'small']],
    [['--chat', '-1']],
    [['--chat', '61']],
    [['--chat', 'often']],
    [['--chat', '']],
    [['--bots', '50', '--ramp-ms', '600', '--duration', '29']], // last start at 29.4 s
    [['--unknown']],
    [['positional']],
  ])('rejects %j', (argv) => {
    expect(() => parseLoadtestArgs(argv)).toThrow(LoadtestArgsError);
  });

  it('validates --auto-loot as a share (M4.10)', () => {
    expect(parseLoadtestArgs(['--auto-loot', '0']).autoLootShare).toBe(0);
    expect(parseLoadtestArgs(['--auto-loot', '1']).autoLootShare).toBe(1);
    expect(() => parseLoadtestArgs(['--auto-loot', '1.5'])).toThrow(/--auto-loot/);
    expect(() => parseLoadtestArgs(['--auto-loot', 'x'])).toThrow(LoadtestArgsError);
  });

  it('refuses --loot without --attack (M5)', () => {
    expect(() => parseLoadtestArgs(['--loot'])).toThrow(LoadtestArgsError);
    expect(() => parseLoadtestArgs(['--loot'])).toThrow(/--loot needs --attack/);
    expect(parseLoadtestArgs(['--attack', '--loot']).loot).toBe(true);
  });

  it('accepts --run shares from 0 to 1 (M4.5)', () => {
    expect(parseLoadtestArgs(['--run', '0']).runShare).toBe(0);
    expect(parseLoadtestArgs(['--run=0.25']).runShare).toBe(0.25);
  });

  it('accepts --steer shares from 0 to 1 (M4.6)', () => {
    expect(parseLoadtestArgs(['--steer', '1']).steerShare).toBe(1);
    expect(parseLoadtestArgs(['--steer=0.2']).steerShare).toBe(0.2);
  });

  it('accepts --chat rates from 0 to 60 per minute (M4.7)', () => {
    expect(parseLoadtestArgs(['--chat', '0']).chatPerMinute).toBe(0);
    expect(parseLoadtestArgs(['--chat=0.5']).chatPerMinute).toBe(0.5);
    expect(parseLoadtestArgs(['--chat', '60']).chatPerMinute).toBe(60);
  });

  it('accepts a duration just past the ramp', () => {
    expect(
      parseLoadtestArgs(['--bots', '50', '--ramp-ms', '600', '--duration', '30']).durationS,
    ).toBe(30);
  });
});

describe('--spread (M6.2)', () => {
  it('is off by default and a flag', () => {
    expect(parseLoadtestArgs([]).spread).toBe(false);
    expect(parseLoadtestArgs(['--spread']).spread).toBe(true);
    expect(parseLoadtestArgs(['--', '--spread', '--attack', '--run', '0.5']).spread).toBe(true);
  });
});

describe('--far (M4.15)', () => {
  it('is off by default', () => {
    expect(parseLoadtestArgs([]).far).toBe(false);
    expect(parseLoadtestArgs(['--', '--far', '--run', '1']).far).toBe(true);
  });
});

describe('--quests (M6.1)', () => {
  it('is a share, off by default', () => {
    expect(parseLoadtestArgs([]).questShare).toBe(0);
    expect(parseLoadtestArgs(['--quests', '0.3']).questShare).toBe(0.3);
    expect(() => parseLoadtestArgs(['--quests', '2'])).toThrow(/--quests/);
  });
});

describe('--shop (M6)', () => {
  it('is a share, off by default', () => {
    expect(parseLoadtestArgs([]).shopShare).toBe(0);
    expect(parseLoadtestArgs(['--shop', '0.2']).shopShare).toBe(0.2);
    expect(() => parseLoadtestArgs(['--shop', '2'])).toThrow(/--shop/);
  });
});

describe('--gather (M6.3)', () => {
  it('takes a waystone, alone', () => {
    expect(parseLoadtestArgs(['--gather', 'kotvin']).gather).toBe('kotvin');
    expect(parseLoadtestArgs([])).not.toHaveProperty('gather');
    expect(() => parseLoadtestArgs(['--gather', 'Kotvín'])).toThrow(/waystone id/);
    expect(() => parseLoadtestArgs(['--gather', 'kotvin', '--spread'])).toThrow(/does not go with/);
    expect(() => parseLoadtestArgs(['--gather', 'kotvin', '--far'])).toThrow(/does not go with/);
  });
});
