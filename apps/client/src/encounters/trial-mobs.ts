/**
 * HN, PV1 (docs/milestones/HN-PV1.md §11): the creatures of the two trials, whose bodies the client makes itself: an empty suit of armour and a stag of stone.
 * Pure. The castle that puts Nikdo on its tower adds a row.
 */
export type TrialBody = 'armour' | 'stag';

const BODIES: Readonly<Record<string, TrialBody>> = {
  'mob.nobody': 'armour',
  'mob.listener': 'stag',
};

/** „Zbraň ven!“: the only attack that comes out of the walls of a hall (`special.from`). */
export const WALL_SKILL = 'skill.nobody_halberds';

/** `appearance` of the content, for the body that waits on its place before anybody begins (`trial-mobs.test.ts` compares them). */
export const TRIAL_LOOKS: Readonly<
  Record<
    TrialBody,
    {
      readonly mob: string;
      readonly model: string;
      readonly color: string;
      readonly scale: number;
      /** It looks this way there (`EncounterDef.spawn.face`), as a heading. */
      readonly heading: number;
    }
  >
> = {
  armour: { mob: 'mob.nobody', model: 'person', color: '#8a8f94', scale: 1.8, heading: 0 },
  stag: {
    ...{ mob: 'mob.listener', model: 'stag', color: '#8b9091', scale: 2.2 },
    heading: Math.atan2(746 - 757, 604 - 600),
  },
};

/** Null = an ordinary creature. */
export const trialBodyOf = (templateId: string): TrialBody | null =>
  Object.hasOwn(BODIES, templateId) ? BODIES[templateId]! : null;
