/**
 * P3 (docs/milestones/T2.md §8): a table of fights of one to three careful players against the open Pan domácí on Dvorek, with five grand draughts each and
 * four marks of five left. Bands: landlord.test.ts.
 */
import type { ClassId, ContentBundle } from '@ronnage/content-schema';
import type { AnswerNow } from '@ronnage/shared';
import { MAGE, partyFight, WARDEN } from './party';
import { wearOf, type Wear } from './wear';

export const LANDLORD = 'mob.landlord';
const FIGHT_LIMIT_S = 420;

export interface Fighter {
  classId: string;
  level: number;
  wear: Wear;
  /** P6: a lent answer. */
  answer?: AnswerNow;
}
export const warden = (level: number, wear: Wear): Fighter => ({ classId: WARDEN, level, wear });
export const mage = (level: number, wear: Wear): Fighter => ({ classId: MAGE, level, wear });

export interface LandlordFights {
  /** Share of the fights won, mean seconds of all. */
  won: number;
  seconds: number;
  /** Per fighter: the share of the fights he stood in at the end. */
  standing: number[];
  line: string;
}

export function landlordFights(
  content: ContentBundle,
  party: readonly Fighter[],
  seeds: readonly number[],
  dodge = 0.8,
  companion = false,
): LandlordFights {
  const all = seeds.map((seed) =>
    partyFight({
      ...{ companion },
      ...{ content, zoneId: 'zone.greenhollow', mob: content.mobs[LANDLORD]!, seed, dodge },
      ...{ level: 20, gear: 'beacon', draughts: 5 },
      ...{ stepsBack: true, pressesAll: true, limitS: FIGHT_LIMIT_S },
      party: party.map(({ classId }) => classId),
      members: party.map(({ classId, level, wear, answer }) => ({
        ...{ level, answer },
        wear: wearOf(content, classId as ClassId, wear),
      })),
    }),
  );
  const mean = (of: (fight: (typeof all)[number]) => number) =>
    all.reduce((sum, fight) => sum + of(fight), 0) / all.length;
  const result = {
    won: mean(({ won }) => Number(won)),
    seconds: mean(({ seconds }) => seconds),
    standing: party.map((_, i) => mean(({ standing }) => Number(standing[i]))),
  };
  const who = party.map(({ classId, level, wear }) => `${classId.slice(6)} ${level} ${wear}`);
  const line =
    `${who.join(' + ')}: won ${(100 * result.won).toFixed(0)} %, ${result.seconds.toFixed(0)} s, ` +
    `stand ${result.standing.map((share) => (100 * share).toFixed(0)).join(' ')} %, ` +
    `health left ${(100 * mean(({ hpLeft }) => hpLeft)).toFixed(0)} %, ` +
    `${mean(({ marked }) => marked).toFixed(1)} hits of ${mean(({ marks }) => marks).toFixed(1)} marks`;
  return { ...result, line };
}
