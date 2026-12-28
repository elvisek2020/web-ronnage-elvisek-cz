/**
 * HN, PV1 (docs/milestones/HN-PV1.md §11): what the banner of a fight with a skin says: one thing at a time, and the rule itself only in the first fights of a character. Pure.
 */
import type { EncounterGuide } from '@ronnage/content-schema';
import type { OwnEncounter } from '../../encounters/encounter-store';
import { fightKindOf, isTrialKind } from '../../encounters/fight-kind';
import type { EventText } from '../event-banner-model';

export const TRIAL_KEYS = {
  draughts: 'ui.trials.draughts',
  silenceKept: 'ui.trials.silence_kept',
  silenceBroken: 'ui.trials.silence_broken',
  pull: 'ui.trials.rope.pull',
  pulling: 'ui.trials.rope.pulling',
  armour: {
    rule: 'ui.trials.armour.rule',
    tin: 'ui.trials.armour.tin',
    pull: 'ui.trials.armour.pull',
    open: 'ui.trials.armour.open',
    slipped: 'ui.trials.armour.slipped',
    walls: 'ui.trials.armour.walls',
    gropes: 'ui.trials.armour.gropes',
  },
  stag: {
    rule: 'ui.trials.stag.rule',
    handsOff: 'ui.trials.stag.hands_off',
    fades: 'ui.trials.stag.fades',
    listens: 'ui.trials.stag.listens',
    heard: 'ui.trials.stag.heard',
    noise: 'ui.trials.stag.noise',
    open: 'ui.trials.stag.open',
    shut: 'ui.trials.stag.shut',
    full: 'ui.trials.stag.full',
  },
} as const;

/** What the state does not say. */
export interface TrialTips {
  /** The rule stands on the banner: not in every fight of the character, and not after it has worked in this one. */
  readonly teaches: boolean;
  /** A mark shut the skin a moment ago. */
  readonly shut: boolean;
  /** One of the first fights, and the creature was led under a lamp that can be pulled. */
  readonly under: boolean;
  /** The halberds are out and have not struck yet: nothing else counts now. */
  readonly walls: boolean;
  /** The rope that slipped was wanted: he pulled, or stands beside one. */
  readonly slips: boolean;
  /** The creature, for its health on the banner; null = out of sight. */
  readonly body: TrialBody | null;
}
export interface TrialBody {
  readonly nameKey: string;
  readonly hpPct: number;
}
export const NO_TIPS: TrialTips = {
  ...{ teaches: true, shut: false, under: false, walls: false, slips: false },
  body: null,
};

export type TrialTone = 'open' | 'hush' | 'slipped' | 'plain';

export interface TrialBanner {
  readonly tone: TrialTone;
  readonly status: EventText | null;
  /** Draughts that still go down, of so many; null = nobody counts them. */
  readonly draughts: { readonly left: number; readonly of: number } | null;
  /** Every blow counts until then (local time), of so long (ms). */
  readonly open: { readonly untilMs: number; readonly ofMs: number } | null;
  /** In the place of the panel of the target, which would stand over the lamps and the creature itself. */
  readonly body: TrialBody | null;
}

/** Null = a fight like any other. */
export function trialBannerOf(
  { phase, phases, rules }: OwnEncounter,
  encounter: EncounterGuide,
  tips: TrialTips,
  nowMs: number,
): TrialBanner | null {
  const kind = fightKindOf(encounter);
  if (!isTrialKind(kind)) return null;
  const { draughtsLeft, hush, openUntilMs, slippedUntilMs } = rules;
  const draughts =
    draughtsLeft === null
      ? null
      : { left: draughtsLeft, of: Math.max(encounter.draughts ?? 0, draughtsLeft) };
  const isOpen = openUntilMs !== null && nowMs < openUntilMs;
  const open = isOpen
    ? { untilMs: openUntilMs, ofMs: encounter.skin?.opensMs ?? openUntilMs - nowMs }
    : null;
  const say = (tone: TrialTone, key: string | null): TrialBanner => ({
    ...{ tone, draughts, open, body: tips.body },
    status: key === null ? null : { key },
  });
  if (kind === 'stag') {
    const { stag } = TRIAL_KEYS;
    if (hush) return say('hush', nowMs < hush.listensAtMs ? stag.fades : stag.listens);
    if (open) return say('open', stag.open);
    if (tips.shut) return say('slipped', stag.shut);
    return say('plain', tips.teaches ? stag.rule : null);
  }
  const { armour } = TRIAL_KEYS;
  if (tips.walls) return say('slipped', armour.walls);
  if (nowMs < slippedUntilMs && tips.slips) return say('slipped', armour.slipped);
  if (open) return say('open', armour.open);
  if (tips.under) return say('hush', armour.pull);
  if (tips.teaches) return say('plain', armour.rule);
  return say('plain', phase === phases ? armour.gropes : null);
}
