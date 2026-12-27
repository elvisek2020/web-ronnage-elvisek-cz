/**
 * P3, P4 (docs/milestones/T2.md §7.4): the private fights are no longer all of them a fire: a shadow at the old lamp, Pan domácí under a cabin in the sand, a stone that knows
 * one word. What each of them says and how it begins and ends is one row here; the picture is in `render/encounters`. Pure.
 */
import type { EncounterGuide, EncounterObjectModel } from '@ronnage/content-schema';
import type { EncounterResult } from '@ronnage/protocol';

export type FightKind = 'fire' | 'shadow' | 'cabin' | 'stone';

const KINDS: Readonly<Record<EncounterObjectModel, FightKind>> = {
  fire_bowl: 'fire',
  old_lamp: 'shadow',
  crab_cabin: 'cabin',
  word_stone: 'stone',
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
