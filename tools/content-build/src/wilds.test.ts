import { describe, expect, it } from 'vitest';
import type { Balance, Item, Mob, QuestsContent, Zone } from '@ronnage/content-schema';
import type { Loaded } from './loaded';
import { checkWilds, type WildsCheckInput } from './wilds';
import type { YamlFile } from './yaml-file';

const source = { file: 'x.yaml', lineOf: () => 1 } as unknown as YamlFile;
const load = <T>(value: unknown): Loaded<T> => ({ value: value as T, source });
const map = <T>(...values: unknown[]) =>
  new Map(values.map((value, index) => [String(index), load<T>(value)]));

const input = (over: Partial<WildsCheckInput> = {}): WildsCheckInput => ({
  balance: load<Balance>({ hazards: { grounds: { ember: {} } } }),
  mobs: map<Mob>({ hazard_proof: ['ember'] }),
  items: map<Item>({ draught: 'mana', use: { kind: 'restore_mp', amount: 5 } }),
  zones: map<Zone>({
    spawns: [
      { mob: 'mob.doe', count: 1, area: 'a', rare: { mob: 'mob.stag', chance: 0.1, after: 10 } },
    ],
  }),
  quests: {
    quests: [
      {
        rare_hunt: true,
        stages: [{ objectives: [{ id: 'a', kind: 'kill', mobs: ['mob.stag'] }] }],
      },
    ],
  } as unknown as QuestsContent,
  catalogs: [
    {
      file: 'cs.yaml',
      catalog: { 'hazard.ember.name': 'x', 'hazard.ember.death': 'x', 'hazard.ember.journal': 'x' },
    },
  ],
  ...over,
});
const messages = (over?: Partial<WildsCheckInput>) =>
  checkWilds(input(over)).map(({ message }) => message);

describe('checkWilds (M4.18)', () => {
  it('accepts consistent content', () => expect(messages()).toEqual([]));

  it('needs words for every ground and knows the grounds of its creatures', () => {
    expect(messages({ catalogs: [{ file: 'cs.yaml', catalog: {} }] })).toHaveLength(3);
    expect(messages({ mobs: map<Mob>({ hazard_proof: ['snow'] }) })).toEqual([
      '"snow" is no ground of balance.hazards',
    ]);
  });

  it('a draught does what its kind says', () => {
    const items = map<Item>({ draught: 'healing', use: { kind: 'restore_mp', amount: 5 } });
    expect(messages({ items })).toEqual(['a healing draught needs use.kind restore_hp']);
  });

  it('a hunted rare mob comes for sure, after a sensible number of kills', () => {
    const zone = (rare: unknown) =>
      map<Zone>({ spawns: [{ mob: 'mob.doe', count: 1, area: 'a', rare }] });
    expect(messages({ zones: zone({ mob: 'mob.stag', chance: 0.1 }) })).toEqual([
      'mob.stag is hunted by a quest, so it needs "after"',
    ]);
    expect(messages({ zones: zone({ mob: 'mob.stag', chance: 0.1, after: 60 }) })).toEqual([
      'must be at most 20',
    ]);
  });
});
