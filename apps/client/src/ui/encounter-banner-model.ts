/**
 * R2.4 (docs/modules/client-encounters.md): what the banner of the own private fight says: which phase of how many, and the one thing that
 * matters now. Pure; the names come from the guide of the content, the rest from `encounter_state` and the cast of the creature.
 */
import type { EncounterGuide } from '@ronnage/content-schema';
import type { EncounterRejectedMessage } from '@ronnage/protocol';
import { isLampFight } from '../answers/lamp';
import {
  DREAM_FIGHT_KEYS,
  fightKindOf,
  isTrialKind,
  SHOAL_FIGHT_KEYS,
  TRIAL_FIGHT_KEYS,
} from '../encounters/fight-kind';
import type { OwnEncounter } from '../encounters/encounter-store';
import { formatClock, type EventText } from './event-banner-model';
import { NO_TIPS, trialBannerOf, type TrialBanner, type TrialTips } from './trials/banner';

/** Client texts of the encounters and portals (tools/content-build/src/summit-ui-i18n-keys.ts, content/i18n/cs.summit-ui.yaml). */
export const ENCOUNTER_KEYS = {
  start: 'ui.encounter.start',
  phaseOf: 'ui.encounter.phase_of',
  rises: 'ui.encounter.rises',
  break: 'ui.encounter.break',
  timeLeft: 'ui.encounter.time_left',
  hurried: 'ui.encounter.hurried',
  /** The things lie in the fire. */
  laid: 'ui.encounter.laid',
  results: {
    won: 'ui.encounter.won',
    died: 'ui.encounter.died',
    left: 'ui.encounter.left',
    time: 'ui.encounter.time',
    cancelled: 'ui.encounter.cancelled',
  },
  /** What helps in a phase, by its id in the content; one without a line has only its name. */
  hints: {
    memory: 'ui.encounter.hint.memory',
    stoking: 'ui.encounter.hint.stoking',
    last_breath: 'ui.encounter.hint.last_breath',
  } as Readonly<Record<string, string>>,
} as const;

/**
 * R3: the fights at the old lamp (cs.answers-ui.yaml): it is the own second shadow, and what helps is the button of the branch that is tried. A
 * class that is not known yet has only the name.
 */
export const LAMP_FIGHT_KEYS = {
  rises: 'ui.lamp.fight.rises',
  results: {
    won: 'ui.lamp.fight.won',
    died: 'ui.lamp.fight.died',
    left: 'ui.lamp.fight.left',
    time: 'ui.lamp.fight.time',
    cancelled: 'ui.lamp.fight.cancelled',
  },
  /** `results.won` while the other half is still to be tried. */
  wonBoth: 'ui.lamp.fight.won_both',
  wonAgain: 'ui.lamp.fight.won_again',
  /** The refusals that speak of a fire at the bowl. */
  refused: {
    in_combat: 'ui.lamp.refused.in_combat',
    too_far: 'ui.lamp.refused.too_far',
    not_needed: 'ui.lamp.refused.not_needed',
    busy: 'ui.lamp.refused.busy',
  } as Readonly<Record<string, string>>,
  hints: {
    'branch.wall': 'ui.lamp.fight.hint.wall',
    'branch.edge': 'ui.lamp.fight.hint.edge',
    'branch.lantern': 'ui.lamp.fight.hint.lantern',
    'branch.lightning': 'ui.lamp.fight.hint.lightning',
  } as Readonly<Record<string, string>>,
} as const;

/** Why a fight did not begin, in the words of the thing it begins at. */
export function encounterRefusalKey(
  guide: readonly EncounterGuide[],
  { i18nKey, id, reason }: EncounterRejectedMessage,
  /** P3, P4: is there a text of this key? `error.encounter_<reason>.<model>` speaks of a cabin or a stone, the plain one of a fire. */
  has: (key: string) => boolean = () => false,
): string {
  const encounter = guide.find((one) => one.id === id);
  const own = `${i18nKey}.${encounter?.object.model ?? ''}`;
  if (encounter && has(own)) return own;
  const isLamp = isLampFight(encounter);
  return (isLamp ? LAMP_FIGHT_KEYS.refused[reason] : undefined) ?? i18nKey;
}

/** The clock stands there only in the last minute (ms): before it nobody is in a hurry. */
export const LAST_MS = 60_000;

/** `break` = the cast runs that somebody has to break: it wins over everything. */
export type EncounterBannerTone =
  | 'plain'
  | 'rises'
  | 'break'
  | 'time'
  /** HN, PV1: every blow counts now; the silence; the rope slipped or the skin was shut. */
  | 'open'
  | 'hush'
  | 'slipped';

export interface EncounterBannerView {
  readonly label: EventText;
  readonly title: EventText;
  readonly phase: number;
  readonly phases: number;
  readonly tone: EncounterBannerTone;
  /** Null = the name of the phase says enough. */
  readonly status: EventText | null;
  /** HN, PV1: draughts that still go down, how long the skin is open, and the health of the creature. */
  readonly trial?: Pick<TrialBanner, 'draughts' | 'open' | 'body'>;
}

export function encounterBannerView(
  own: OwnEncounter | null,
  guide: readonly EncounterGuide[],
  /** The creature casts something that can be broken. */
  gold: boolean,
  nowMs: number,
  /** R3: the branch whose button counts now, null = none. */
  branchId: string | null = null,
  /** HN, PV1. */
  tips: TrialTips = NO_TIPS,
): EncounterBannerView | null {
  const encounter = own && guide.find(({ id }) => id === own.id);
  if (!own || !encounter) return null;
  const { endsAtMs, fightsAtMs, hurried, phase, phases } = own;
  const here = encounter.phases[phase - 1];
  const trial = trialBannerOf(own, encounter, tips, nowMs);
  const base = {
    label: { key: encounter.nameKey },
    title: { key: here?.nameKey ?? encounter.nameKey },
    phase,
    phases,
    ...(trial ? { trial: { draughts: trial.draughts, open: trial.open, body: trial.body } } : {}),
  };
  const isLamp = isLampFight(encounter);
  const kind = fightKindOf(encounter);
  if (nowMs < fightsAtMs) {
    const key =
      kind === 'cabin' || kind === 'stone'
        ? SHOAL_FIGHT_KEYS[kind].rises
        : isLamp
          ? LAMP_FIGHT_KEYS.rises
          : kind === 'dream'
            ? DREAM_FIGHT_KEYS.rises
            : isTrialKind(kind)
              ? TRIAL_FIGHT_KEYS[kind].rises
              : ENCOUNTER_KEYS.rises;
    return { ...base, tone: 'rises', status: { key } };
  }
  if (gold) return { ...base, tone: 'break', status: { key: ENCOUNTER_KEYS.break } };
  // What a hand has to do now goes before the clock, the rule itself behind it.
  if (trial && trial.tone !== 'plain') return { ...base, tone: trial.tone, status: trial.status };
  const leftMs = endsAtMs - nowMs;
  if (leftMs <= LAST_MS) {
    const status = { key: ENCOUNTER_KEYS.timeLeft, params: { time: formatClock(leftMs) } };
    return { ...base, tone: 'time', status };
  }
  if (trial) return { ...base, tone: 'plain', status: trial.status };
  if (isLamp) {
    const hint = branchId === null ? undefined : LAMP_FIGHT_KEYS.hints[branchId];
    return { ...base, tone: 'plain', status: hint === undefined ? null : { key: hint } };
  }
  const { hints, hurried: sooner } = kind === 'dream' ? DREAM_FIGHT_KEYS : ENCOUNTER_KEYS;
  const hint = here && Object.hasOwn(hints, here.id) ? here.id : null;
  const key = hurried ? sooner : hint && hints[hint]!;
  return { ...base, tone: 'plain', status: key ? { key } : null };
}
