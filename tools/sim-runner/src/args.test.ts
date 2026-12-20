import { describe, expect, it } from 'vitest';
import { CliArgsError, parseCliArgs } from './args';

describe('parseCliArgs', () => {
  it('applies defaults', () => {
    expect(parseCliArgs([], '/b.json')).toEqual({
      ticks: 1000,
      seed: 42,
      tickMs: 100,
      bundle: '/b.json',
      help: false,
    });
  });

  it('parses all options', () => {
    expect(
      parseCliArgs(
        ['--ticks', '5', '--seed=-3', '--tick-ms', '50', '--bundle', 'x.json', '--help'],
        '/b.json',
      ),
    ).toEqual({ ticks: 5, seed: -3, tickMs: 50, bundle: 'x.json', help: true });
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
    [['--unknown']],
    [['positional']],
  ])('rejects %j', (argv) => {
    expect(() => parseCliArgs(argv, '/b.json')).toThrow(CliArgsError);
  });
});
