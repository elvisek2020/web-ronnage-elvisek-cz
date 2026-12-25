import { describe, expect, it } from 'vitest';
import { chestsOf, thingsIn } from './chest-fixture';
import { ChestModel } from './chest-model';

const delta = (revision: number, over = {}) => ({
  chest: 'own' as const,
  revision,
  upserted: [],
  removed: [],
  mine: true,
  ...over,
});

describe('both chests as the server said them', () => {
  it('a change applies only as the next one; after a gap everything waits for chest_open', () => {
    const chests = new ChestModel();
    expect(chests.apply(delta(1))).toBe(false);
    chests.open(chestsOf([['pelt', 3]]));
    const [pelts] = thingsIn(100, [['pelt', 9]]);
    expect(chests.apply(delta(2, { upserted: [pelts] }))).toBe(true);
    expect(chests.at('own', 'chest:0')?.qty).toBe(9);
    expect(chests.apply(delta(2, { removed: ['chest:0'] }))).toBe(false);
    expect(chests.apply(delta(4, { removed: ['chest:0'] }))).toBe(false);
    expect(chests.entries('own')).toHaveLength(1);
    chests.open(chestsOf([], [], { revision: 4 }));
    expect(chests.entries('own')).toEqual([]);
    expect(chests.apply(delta(5, { chest: 'shared', currency: 40 }))).toBe(true);
    expect([chests.currency('own'), chests.currency('shared')]).toEqual([0, 40]);
  });

  it('an older reading never takes a side back, each side by itself', () => {
    const chests = new ChestModel();
    chests.open(chestsOf([['pelt', 3]], [], { revision: 7 }));
    const older = chestsOf([], [['silk', 2]], { revision: 6 });
    older.shared.revision = 8;
    chests.open(older);
    expect(chests.entries('own')).toHaveLength(1);
    expect(chests.entries('shared')).toHaveLength(1);
  });

  it('things above the size are still drawn', () => {
    const chests = new ChestModel();
    expect(chests.places('own')).toBe(0);
    chests.open(chestsOf([null, null, null, null, ['pelt', 1]], [], { slots: 3 }));
    expect([chests.slots('own'), chests.places('own'), chests.places('shared')]).toEqual([3, 5, 3]);
  });
});
