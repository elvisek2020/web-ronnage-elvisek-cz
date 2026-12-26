/**
 * R2.1 (docs/milestones/R2.md §2.1): what the marks of the six strong creatures do to their fights, in the real simulation: whoever
 * leaves four of five has about the fight of before, whoever leaves all an easier one, whoever stands still pays. Compared with
 * the same creatures without their marks.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle, Mob } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import type { GearTier } from './economy';
import { MAGE, partyFight, placesOf, WARDEN } from './party';

const ZONE_ID = 'zone.greenhollow';
const RUNS = 16;

let content: ContentBundle;
/** The same without a mark. */
let plain: ContentBundle;

beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
  const isPlain = (id: string) => content.skills[id]?.ground === undefined;
  const strip = (mob: Mob): Mob => ({ ...mob, skills: mob.skills.filter(isPlain) });
  plain = {
    ...content,
    mobs: Object.fromEntries(Object.values(content.mobs).map((mob) => [mob.id, strip(mob)])),
  };
}, 900_000);

interface Fight {
  mob: string;
  level: number;
  gear: GearTier['name'];
  draughts: number;
}
const FIGHTS: Fight[] = [
  { mob: 'mob.ancient_stoneshell', level: 8, gear: 'glade', draughts: 1 },
  { mob: 'mob.stoneback_colossus', level: 18, gear: 'beacon', draughts: 2 },
  { mob: 'mob.arch_warden', level: 16, gear: 'highland', draughts: 1 },
  { mob: 'mob.ash_foreman', level: 18, gear: 'highland', draughts: 1 },
  { mob: 'mob.ash_lord', level: 19, gear: 'beacon', draughts: 3 },
  { mob: 'mob.storm_aurochs', level: 20, gear: 'beacon', draughts: 3 },
];

/** Fights won, health lost a second, seconds between two marks. */
function measure(bundle: ContentBundle, fight: Fight, classId: string, dodge?: number) {
  const { mob, ...rest } = fight;
  const places = placesOf(content, ZONE_ID, mob).length;
  const results = Array.from({ length: RUNS }, (_, i) =>
    partyFight({
      content: bundle,
      zoneId: ZONE_ID,
      mob: bundle.mobs[mob]!,
      party: [classId],
      seed: i + 1,
      place: i % places,
      ...(dodge === undefined ? {} : { dodge }),
      ...rest,
    }),
  );
  const sum = (of: (r: (typeof results)[number]) => number) =>
    results.reduce((total, r) => total + of(r), 0);
  return {
    won: results.filter(({ won }) => won).length,
    lossPerS: sum(({ taken, seconds }) => taken / seconds) / RUNS,
    everyS: sum(({ seconds }) => seconds) / sum(({ marks }) => marks),
  };
}

describe.each(FIGHTS)('$mob', (fight) => {
  it.each([WARDEN, MAGE])(
    'against %s',
    (classId) => {
      const before = measure(plain, fight, classId);
      const good = measure(content, fight, classId, 0.8);
      const perfect = measure(content, fight, classId, 1);
      const still = measure(content, fight, classId);
      const share = ({ lossPerS }: typeof before) => lossPerS / before.lossPerS;
      const line = JSON.stringify({ before, good, perfect, still });
      expect(good.everyS, line).toBeGreaterThan(6.5);
      expect(good.everyS, line).toBeLessThan(10);
      // Never harder than before for whoever reads the ground, and no walk in the park either.
      expect(share(good), line).toBeLessThan(1.1);
      expect(share(good), line).toBeGreaterThan(0.55);
      expect(share(perfect), line).toBeLessThan(1);
      expect(good.won, line).toBeGreaterThanOrEqual(before.won - RUNS / 4);
      // The ring of the arch warden is for those who stand away from him; at his shell it hits nobody.
      if (fight.mob !== 'mob.arch_warden') {
        expect(share(still), line).toBeGreaterThan(1);
        expect(share(still), line).toBeGreaterThan(share(good) + 0.15);
      }
    },
    60_000,
  );
});
