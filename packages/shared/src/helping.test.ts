import { describe, expect, it } from 'vitest';
import { helpNow, type HelpAsk, type HelpGiven, type HelpRules } from './helping';

const RULES: HelpRules = {
  bun: { heals: 0.08, below_hp: 0.8, every_s: 10 },
  loaf: { heals: 0.3, strong_heals: 0.15, below_hp: 0.4, every_s: 60 },
  deed_s: 6,
};
const NOW = 100_000;
const ask = (more: Partial<HelpAsk> = {}): HelpAsk => ({
  ...{ nowMs: NOW, health: 0.7, deedAtMs: NOW - 1000, against: 'ordinary', burns: false },
  ...{ last: undefined, helpers: ['tonik'] },
  ...more,
});
const what = (more: Partial<HelpAsk>) => {
  const help = helpNow(RULES, ask(more));
  return help && [help.kind, help.heals];
};

describe('who helps, and with what', () => {
  it.each<[string, Partial<HelpAsk>, unknown]>([
    ['a scratch', { health: 0.8 }, null],
    ['something bites', { health: 0.79 }, ['bun', 0.08]],
    ['not that bad yet', { health: 0.4 }, ['bun', 0.08]],
    ['it is bad', { health: 0.39 }, ['loaf', 0.3]],
    ['a strong one: no bun', { against: 'strong' }, null],
    ['a strong one, and it is bad', { against: 'strong', health: 0.1 }, ['loaf', 0.15]],
    ['nobody is at him', { against: 'nobody', health: 0.1 }, null],
    ['a fight he only watches', { against: 'watched', health: 0.1 }, null],
    ['he stands in the fire', { burns: true, health: 0.1 }, null],
    ['he did something just now', { deedAtMs: NOW - 6000 }, ['bun', 0.08]],
    ['he does nothing', { deedAtMs: NOW - 6001, health: 0.1 }, null],
    ['nobody near', { helpers: [] }, null],
  ])('%s', (_, more, expected) => expect(what(more)).toEqual(expected));
});

describe('one wait for all of them', () => {
  const given = (more: Partial<HelpGiven>): HelpGiven => ({
    ...{ by: 'tonik', bunAtMs: 0, loafAtMs: 0 },
    ...more,
  });

  it('a bun every ten seconds, a loaf once a minute; in between the bun, and never both at once', () => {
    let last: HelpGiven | undefined;
    const heard: [number, string][] = [];
    for (let s = 0; s <= 65; s++) {
      const nowMs = NOW + s * 1000;
      const help = helpNow(RULES, ask({ nowMs, deedAtMs: nowMs, health: 0.3, last }));
      if (!help) continue;
      last = help.given;
      heard.push([s, help.kind]);
    }
    expect(heard).toEqual([
      [0, 'loaf'],
      ...[10, 20, 30, 40, 50].map((s) => [s, 'bun']),
      [60, 'loaf'],
    ]);
  });

  it('a loaf does not wait for the bun before it', () => {
    const last = given({ bunAtMs: NOW + 9000 });
    expect(what({ last })).toBeNull();
    expect(what({ last, health: 0.2 })).toEqual(['loaf', 0.3]);
  });

  it('two helpers take turns and give no more than one of them', () => {
    const helpers = ['dog', 'tonik'];
    const by = (last: HelpGiven | undefined) => helpNow(RULES, ask({ helpers, last }))?.by;
    expect([by(undefined), by(given({ by: 'dog' })), by(given({ by: 'tonik' }))]).toEqual([
      ...['dog', 'tonik', 'dog'],
    ]);
    expect(by(given({ by: 'dog', bunAtMs: NOW + 1 }))).toBeUndefined();
    // Whoever is alone helps every time.
    expect(helpNow(RULES, ask({ last: given({}) }))?.by).toBe('tonik');
  });
});
