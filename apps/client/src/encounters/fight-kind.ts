/**
 * P3, P4 (docs/milestones/T2.md §7.4): the private fights are no longer all of them a fire: a shadow at the old lamp, Pan domácí under a cabin in the sand, a stone that knows
 * one word. What each of them says and how it begins and ends is one row here; the picture is in `render/encounters`. Pure.
 */
import type { EncounterGuide, EncounterObjectModel } from '@ronnage/content-schema';
import type { EncounterResult } from '@ronnage/protocol';
import type { TrialBody } from './trial-mobs';

export type FightKind = 'fire' | 'shadow' | 'cabin' | 'stone' | 'dream' | 'armour' | 'stag';

const KINDS: Readonly<Record<EncounterObjectModel, FightKind>> = {
  fire_bowl: 'fire',
  old_lamp: 'shadow',
  crab_cabin: 'cabin',
  word_stone: 'stone',
  // V1: warm ground, and what gets up there.
  warm_ground: 'dream',
  // HN, PV1 (docs/milestones/HN-PV1.md §11): an empty suit of armour and a stag of stone.
  armour_stand: 'armour',
  stone_stag: 'stag',
};

export const fightKindOf = (guide: Pick<EncounterGuide, 'object'> | undefined): FightKind =>
  guide ? KINDS[guide.object.model] : 'fire';

export interface ShoalFightKeys {
  /** The plate over what one begins it at. */
  readonly start: string;
  readonly rises: string;
  readonly results: Readonly<Record<EncounterResult, string>>;
}

const keysOf = (what: 'cabin' | 'stone'): ShoalFightKeys => ({
  start: `ui.shoals.${what}.call`,
  rises: `ui.shoals.${what}.rises`,
  results: {
    won: `ui.shoals.${what}.won`,
    died: `ui.shoals.${what}.died`,
    left: `ui.shoals.${what}.left`,
    time: `ui.shoals.${what}.time`,
    cancelled: `ui.shoals.${what}.cancelled`,
  },
});
export const SHOAL_FIGHT_KEYS = { cabin: keysOf('cabin'), stone: keysOf('stone') } as const;
/** The word was said and the sea came: a line of the diary. */
export const WORD_SAID_KEY = 'ui.shoals.stone.said';
/** What the target frame calls the health of the stone. */
export const VOICE_KEY = 'ui.shoals.stone.voice';

/** Pan domácí begins to rise so long before he fights (ms): until then only his cabin shakes. */
export const CABIN_RISES_MS = 1_700;

const trialKeysOf = (what: TrialBody): ShoalFightKeys => ({
  start: `ui.trials.${what}.call`,
  rises: `ui.trials.${what}.rises`,
  results: {
    won: `ui.trials.${what}.won`,
    died: `ui.trials.${what}.died`,
    left: `ui.trials.${what}.left`,
    time: `ui.trials.${what}.time`,
    cancelled: `ui.trials.${what}.cancelled`,
  },
});
/** HN, PV1 (cs.trials-ui.yaml); the rules of both have words of their own (`ui/trials/words.ts`). */
export const TRIAL_FIGHT_KEYS = {
  armour: trialKeysOf('armour'),
  stag: trialKeysOf('stag'),
} as const;

export const isTrialKind = (kind: FightKind): kind is TrialBody =>
  kind === 'armour' || kind === 'stag';

/** V1: what counts in a phase of a dream, by its id in the content: the one sentence of the rule first. Another phase has only its name. */
const DREAM_HINTS: Readonly<Record<string, string>> = {
  dozes: 'ui.dream.hint.dozes',
  turns: 'ui.dream.hint.turns',
};
const DREAM_RESULTS: Readonly<Record<EncounterResult, string>> = {
  won: 'ui.dream.won',
  died: 'ui.dream.died',
  left: 'ui.dream.left',
  time: 'ui.dream.time',
  cancelled: 'ui.dream.cancelled',
};
/** V1 (cs.dreams-ui.yaml): a dream lies down and sleeps on, nobody dies of it. */
export const DREAM_FIGHT_KEYS = {
  start: 'ui.dream.call',
  rises: 'ui.dream.rises',
  results: DREAM_RESULTS,
  hints: DREAM_HINTS,
  hurried: 'ui.dream.hurried',
} as const;
