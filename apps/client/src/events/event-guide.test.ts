import type { EventChainGuide } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { aftermathGuideOf, bakedEventGuide, stepGuideOf } from './event-guide';

const place = { x: 1, z: 2, radius: 3 };
const GUIDE: EventChainGuide[] = [
  {
    id: 'event.foreign_fire',
    nameKey: 'event.foreign_fire.name',
    zone: 'zone.test',
    minLevel: 15,
    steps: [{ id: 'smoke', kind: 'hunt', nameKey: 'event.foreign_fire.smoke.name', place }],
    aftermaths: [
      {
        id: 'quiet_night',
        nameKey: 'event.foreign_fire.quiet.name',
        look: 'calm',
        places: [place],
      },
    ],
  },
];

describe('the guide of the chains (R2.3)', () => {
  it('is empty outside a build', () => {
    expect(bakedEventGuide()).toEqual([]);
  });

  it('finds steps and aftermaths by the ids the server sends, nothing for unknown ones', () => {
    expect(stepGuideOf(GUIDE, 'event.foreign_fire', 'smoke')?.place).toEqual(place);
    expect(stepGuideOf(GUIDE, 'event.foreign_fire', undefined)).toBeUndefined();
    expect(stepGuideOf(GUIDE, 'event.other', 'smoke')).toBeUndefined();
    expect(aftermathGuideOf(GUIDE, 'event.foreign_fire', 'quiet_night')?.look).toBe('calm');
    expect(aftermathGuideOf(GUIDE, 'event.foreign_fire', 'smoke')).toBeUndefined();
  });
});
