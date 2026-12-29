/** D2: a companion for tests: one line of each kind, so that nothing hangs on chance. */
import type { CompanionGuide, CompanionLine, NpcGuideEntry } from '@ronnage/content-schema';

const PLAIN = [
  ...(['any', 'sits', 'narrow', 'level', 'got_up', 'brings', 'pebble', 'whistled'] as const),
  ...(['bun', 'loaf', 'watches'] as const),
  ...(['waits', 'follows', 'goes_home', 'on_foot', 'back', 'company'] as const),
];
const LINES: readonly CompanionLine[] = [
  ...PLAIN.map((on) => ({ id: on, on })),
  { id: 'camp', on: 'refuses', refusal: 'camp' },
  { id: 'wolf', on: 'creature', mobs: ['mob.wolf'] },
];

export const TEST_COMPANION = 'companion.friend';
export const TEST_COMPANION_PERSON = 'npc.friend';

export const TEST_COMPANIONS: CompanionGuide = {
  talk: {
    ...{ gap_s: 90, evening_s: 14_400, show_s: 5, calm_s: 6 },
    ...{ late_after_s: 3600, late_gap_s: 165, pebble_again_s: 1200, remember_days: 14 },
    ...{ sight_m: 25, narrow_hp: 0.2, warn_after_ms: 700 },
  },
  pebbleEveryS: 60,
  foodWordsEveryS: 600,
  companions: [
    {
      id: TEST_COMPANION,
      npc: TEST_COMPANION_PERSON,
      nameKey: `${TEST_COMPANION_PERSON}.name`,
      quest: 'quest.somebody',
      lines: [...LINES],
    },
  ],
};

/** The person he is while he sits at home. */
export const companionPerson = (x: number, z: number): NpcGuideEntry => ({
  id: TEST_COMPANION_PERSON,
  nameKey: `${TEST_COMPANION_PERSON}.name`,
  role: 'traveller',
  roleKey: `${TEST_COMPANION_PERSON}.role`,
  ...{ x, z, heading: 0 },
  look: {
    ...{ outfit: 'plain', color: '#cdbd93', legs: null, wear: [], appearance: {} },
    ...{ weapon: null, offhand: null },
  },
  ...{ idle: 'stand', kit: 'none', sells: false },
});
