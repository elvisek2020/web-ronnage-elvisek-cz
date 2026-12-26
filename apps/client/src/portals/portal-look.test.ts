import type { WorldGuidePortal } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { portalLookOf, portalsNow } from './portal-look';

const up: WorldGuidePortal = {
  ...{ id: 'up', nameKey: 'portal.up.name', x: 10, z: 20, useRadiusM: 3 },
  ...{ arrive: { x: 50, z: 50 }, quest: 'quest.last' },
};
const down: WorldGuidePortal = { ...up, id: 'down', nameKey: 'portal.down.name', quest: null };
const who = ({ active = [] as string[], done = [] as string[] } = {}) => ({
  active: new Map(active.map((id) => [id, { stage: 0, counts: {}, points: {}, period: '' }])),
  done: new Set(done),
});

describe('an arch as the character sees it (R2.4)', () => {
  it('sleeps until its quest is taken, calls while it runs, is open for ever after', () => {
    expect(portalLookOf(up, who())).toBe('asleep');
    expect(portalLookOf(up, who({ active: ['quest.last'] }))).toBe('calling');
    expect(portalLookOf(up, who({ done: ['quest.last'] }))).toBe('open');
    expect(portalLookOf(up, who({ active: ['quest.other'], done: ['quest.first'] }))).toBe(
      'asleep',
    );
  });

  it('without a quest it is always open, also before the log is known', () => {
    expect(portalLookOf(down, null)).toBe('open');
    expect(portalLookOf(up, null)).toBe('asleep');
  });

  it('keeps its look while the log is closed', () => {
    const open = portalsNow([up, down], who({ done: ['quest.last'] }));
    expect(open.map(({ index, look }) => [index, look])).toEqual([
      [0, 'open'],
      [1, 'open'],
    ]);
    expect(portalsNow([up, down], null, open)[0]?.look).toBe('open');
    expect(portalsNow([up, down], who(), open)[0]?.look).toBe('asleep');
  });
});
