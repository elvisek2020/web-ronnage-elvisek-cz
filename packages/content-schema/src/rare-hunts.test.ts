import { describe, expect, it } from 'vitest';
import {
  questCatalogOf,
  rareGroundsOf,
  rareHuntOf,
  rareHuntsOf,
  type QuestCatalogSource,
} from './quest-catalog';
import type { QuestsContent } from './quests';
import type { Zone } from './schemas';

const zone: Pick<Zone, 'spawns'> = {
  spawns: [
    {
      mob: 'mob.doe',
      count: 3,
      area: 'glades_3',
      rare: { mob: 'mob.stag', chance: 0.06, after: 16 },
    },
    { mob: 'mob.boar', count: 5, area: 'glades_3' },
    { mob: 'mob.doe', count: 3, center: { x: 1, z: 2 }, radius: 5 },
    { mob: 'mob.frog', count: 3, area: 'pond', rare: { mob: 'mob.king', chance: 0.05 } },
  ],
};
const zones = { 'zone.a': zone };

describe('rare hunts (M4.18)', () => {
  it('count every spawn of the ground, and only rare mobs with `after`', () => {
    expect(rareGroundsOf(zone)).toEqual(new Map([['mob.stag', { after: 16, spawns: [0, 1] }]]));
  });

  it('are the kill objectives nothing else can fulfil', () => {
    const kill = (...mobs: `mob.${string}`[]) =>
      ({ id: 'a', kind: 'kill', mobs, count: 1 }) as const;
    expect(rareHuntOf(kill('mob.stag'), zones)).toEqual({ mobId: 'mob.stag', after: 16 });
    expect(rareHuntOf(kill('mob.stag', 'mob.doe'), zones)).toBeNull();
    expect(rareHuntOf(kill('mob.king'), zones)).toBeNull();
    expect(rareHuntOf({ id: 'a', kind: 'visit', area: 'glades_3' }, zones)).toBeNull();
    const content = {
      quests: [{ id: 'quest.stag', stages: [{ objectives: [kill('mob.stag')] }] }],
      boards: [{ contracts: [{ id: 'contract.doe', objective: kill('mob.doe') }] }],
    } as unknown as QuestsContent;
    expect(rareHuntsOf(content, zones)).toEqual({
      'quest.stag': { a: { mobId: 'mob.stag', after: 16 } },
    });
  });

  it('the hint is the whole ground, one circle, not the biggest herd of its creatures', () => {
    const stag = {
      id: 'quest.stag',
      giver: 'npc.a',
      min_level: 1,
      stages: [{ objectives: [{ id: 'a', kind: 'kill', mobs: ['mob.stag'], count: 1 }] }],
    };
    const catalog = questCatalogOf({
      quests: { quests: [stag], boards: [], objects: [] },
      zones: { 'zone.a': { ...zone, map: 'map.a', npcs: [], areas: [] } },
      maps: { 'map.a': { areas: [{ name: 'glades_3', x: 10, z: 20, width: 40, depth: 20 }] } },
      mobs: {},
      drop_tables: {},
    } as unknown as QuestCatalogSource);
    expect(catalog?.hints['quest.stag']).toEqual({
      a: [{ shape: 'circle', zone: 'zone.a', x: 30, z: 30, radius: 16 }],
    });
  });
});
