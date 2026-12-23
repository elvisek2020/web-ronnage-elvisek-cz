import { describe, expect, it } from 'vitest';
import { CliArgsError, parseCliArgs } from './args';

describe('parseCliArgs', () => {
  it('applies defaults', () => {
    expect(parseCliArgs([], '/b.json')).toEqual({
      ticks: 1000,
      seed: 42,
      tickMs: 100,
      bundle: '/b.json',
      scenario: 'walkers',
      walkers: 50,
      maxDesyncM: 0.5,
      help: false,
    });
  });

  it('parses all options', () => {
    expect(
      parseCliArgs(
        [
          '--ticks',
          '5',
          '--seed=-3',
          '--tick-ms',
          '50',
          '--bundle',
          'x.json',
          '--scenario',
          'steer',
          '--walkers',
          '0',
          '--max-desync-m',
          '0.25',
          '--help',
        ],
        '/b.json',
      ),
    ).toEqual({
      ticks: 5,
      seed: -3,
      tickMs: 50,
      bundle: 'x.json',
      scenario: 'steer',
      walkers: 0,
      maxDesyncM: 0.25,
      help: true,
    });
  });

  it('accepts every scenario, including loot (M5) and skills (M7)', () => {
    for (const scenario of ['idle', 'walkers', 'combat', 'steer', 'loot', 'skills']) {
      expect(parseCliArgs(['--scenario', scenario], '/b.json').scenario).toBe(scenario);
    }
  });

  it('takes --far and --super-factor (M4.15)', () => {
    expect(parseCliArgs(['--far'], '/b.json').far).toBe(true);
    const steer = parseCliArgs(['--scenario', 'steer', '--super-factor', '3'], '/b.json');
    expect(steer.superFactor).toBe(3);
    expect(() => parseCliArgs(['--super-factor', '5'], '/b.json')).toThrow(CliArgsError);
  });

  it('gives the shop scenario its own defaults (M6)', () => {
    expect(parseCliArgs(['--scenario', 'shop'], '/b.json')).toMatchObject({
      scenario: 'shop',
      ticks: 3000,
      walkers: 40,
    });
  });

  it('derives the tick length from --hz, like the server', () => {
    expect(parseCliArgs(['--hz', '30'], '/b.json').tickMs).toBe(1000 / 30);
  });

  it.each([
    [['--hz', '30', '--tick-ms', '33']],
    [['--hz', '0']],
    [['--hz', '1001']],
    [['--hz', '7.5']],
    [['--ticks', '0']],
    [['--ticks', 'abc']],
    [['--seed', '1.5']],
    [['--seed', '']],
    [['--tick-ms', '-1']],
    [['--scenario', 'crowd']],
    [['--scenario', '']],
    [['--walkers', '-1']],
    [['--walkers', '2.5']],
    [['--walkers', '10001']],
    [['--max-desync-m', '0']],
    [['--max-desync-m', '-0.5']],
    [['--max-desync-m', 'abc']],
    [['--max-desync-m', '']],
    [['--unknown']],
    [['positional']],
  ])('rejects %j', (argv) => {
    expect(() => parseCliArgs(argv, '/b.json')).toThrow(CliArgsError);
  });
});
