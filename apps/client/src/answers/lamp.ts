/**
 * R3 (docs/milestones/R3.md §7.3, docs/modules/client-answers.md „Karta u staré lampy“): what the card at the old lamp offers. The server alone lets a
 * fight begin and takes an answer (`branch_choose`); here the own quest log, the bag and the bar say what is worth asking. Pure.
 */
import type { BranchAnswer, BranchGuide, EncounterGuide } from '@ronnage/content-schema';
import { BRANCH_ANSWERS } from '@ronnage/content-schema';
import type { HotbarEntry } from '@ronnage/protocol';
import { isOver, isWanted, type LogView } from '../encounters/wanted';

/** The log of quests as far as the lamp asks it. */
export type LampLog = LogView & { isDone(questId: string): boolean };

export interface LampSources {
  readonly guide: BranchGuide | null;
  readonly classId: string;
  readonly encounters: readonly EncounterGuide[];
  readonly log: LampLog | null;
  /** The own answer, never a lent one. */
  readonly own: BranchAnswer | null;
  /** Its buttons that are learned; they hold after another answer. */
  readonly rank: number;
  /** Candles in the bag. */
  readonly candles: number;
  readonly bar: readonly (HotbarEntry | null)[];
}

/** `first` = free; `other` = costs a candle; `own` = it is the answer already; `later` = both have to be tried first. */
export type LampReply = 'first' | 'other' | 'own' | 'later';

export interface LampHalf {
  readonly answer: BranchAnswer;
  readonly nameKey: string;
  readonly descKey: string;
  /** The first button: the old skill and what it becomes. */
  readonly place: string;
  readonly form: string;
  /** The buttons that come after it, for skill points; `sp` null = learned already. */
  readonly more: readonly { readonly form: string; readonly sp: number | null }[];
  /** The fight that lends this answer. */
  readonly fight: string;
  readonly tried: boolean;
  readonly reply: LampReply;
  /** The old button lies on no page of the bar: in the fight there would be nothing to press. */
  readonly offBar: boolean;
}

export interface LampCard {
  readonly halves: readonly LampHalf[];
  /** Null = an answer costs nothing (yet). */
  readonly candle: { readonly itemId: string; readonly count: number } | null;
}

/** Null = the lamp asks this character nothing: the trial has not come so far, or the build has none. */
export function lampCard(sources: LampSources): LampCard | null {
  const { bar, candles, classId, encounters, guide, log, own, rank } = sources;
  const branches = guide?.classes[classId];
  const question = guide?.question;
  if (!branches || !question || !log?.who()) return null;
  const isFree = log.isDone(question.quest);
  const halves = BRANCH_ANSWERS.flatMap((answer) => {
    const fight = encounters.find(({ lends }) => lends === answer);
    const first = branches[answer].ranks[0];
    return fight && first ? [{ answer, fight: fight.id, first }] : [];
  });
  const tried = (fight: string) => isFree || isOver(log, fight);
  const asks = isFree || halves.some(({ fight }) => isWanted(log, fight) || tried(fight));
  if (!asks || halves.length < BRANCH_ANSWERS.length) return null;
  const both = halves.every(({ fight }) => tried(fight));
  const reply = (answer: BranchAnswer): LampReply =>
    own === answer ? 'own' : own !== null ? 'other' : both ? 'first' : 'later';
  return {
    halves: halves.map(({ answer, fight, first }) => ({
      answer,
      nameKey: branches[answer].name_key,
      descKey: branches[answer].desc_key,
      place: first.place,
      form: first.form,
      more: branches[answer].ranks
        .slice(1)
        .map(({ form, sp = 0 }, i) => ({ form, sp: rank >= i + 2 ? null : sp })),
      fight,
      tried: tried(fight),
      reply: reply(answer),
      offBar: !bar.some((entry) => entry?.type === 'skill' && entry.id === first.place),
    })),
    candle: own === null ? null : { itemId: question.candle, count: candles },
  };
}

/** The lamp of the zone: both fights stand at one object. Null = there is none. */
export function lampOf(
  encounters: readonly EncounterGuide[],
  zoneId: string,
): { readonly index: number; readonly guide: EncounterGuide } | null {
  const index = encounters.findIndex(
    ({ object, zone }) => zone === zoneId && object.model === 'old_lamp',
  );
  const guide = encounters[index];
  return guide ? { index, guide } : null;
}

export const isLampFight = (guide: Pick<EncounterGuide, 'object'> | null | undefined): boolean =>
  guide?.object.model === 'old_lamp';
