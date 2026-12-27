import { describe, expect, it } from 'vitest';
import { guestNamesOf } from './guest-names';

const names = guestNamesOf({
  names: { prefix: 'Host', adjectives: ['Tichý', 'Ranní'], nouns: ['Rys', 'Kos', 'Čáp'] },
});

describe('names of guests (G1)', () => {
  it('are every adjective with every noun', () => {
    expect(names.all.map(({ name }) => name)).toEqual([
      'HostTichýRys',
      'HostTichýKos',
      'HostTichýČáp',
      'HostRanníRys',
      'HostRanníKos',
      'HostRanníČáp',
    ]);
    expect(names.all[2]?.key).toBe('hosttichýčáp');
  });

  it('are closed for players however they are written, and nothing else is', () => {
    for (const given of ['HostTichýRys', 'hosttichýrys', 'HOSTRANNÍČÁP', ' HostTichýKos '])
      expect(names.has(given), given).toBe(true);
    for (const own of ['Hostivít', 'Host', 'TichýRys', 'HostRysTichý', 'HostTichýRysa'])
      expect([names.has(own), names.resembles(own)], own).toEqual([false, false]);
  });

  it('nobody may choose one without its accents either, but it silences nobody', () => {
    for (const like of ['HostTichyRys', 'hostrannicap', ' HostTichýRys '])
      expect(names.resembles(like), like).toBe(true);
    expect(names.has('HostTichyRys')).toBe(false);
  });

  it('nobody has one without the content', () => {
    const none = guestNamesOf(undefined);
    expect(none.all).toEqual([]);
    expect([none.has(''), none.has('HostTichýRys')]).toEqual([false, false]);
  });
});
