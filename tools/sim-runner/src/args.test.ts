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
          'idle',
          '--walkers',
          '0',
          '--help',
        ],
        '/b.json',
      ),
    ).toEqual({
      ticks: 5,
      seed: -3,
      tickMs: 50,
      bundle: 'x.json',
      scenario: 'idle',
      walkers: 0,
      help: true,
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
    [['--unknown']],
    [['positional']],
  ])('rejects %j', (argv) => {
    expect(() => parseCliArgs(argv, '/b.json')).toThrow(CliArgsError);
  });
});
