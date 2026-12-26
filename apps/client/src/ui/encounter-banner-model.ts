/**
 * R2.4 (docs/modules/client-encounters.md): what the banner of the own private fight says: which phase of how many, and the one thing that
 * matters now. Pure; the names come from the guide of the content, the rest from `encounter_state` and the cast of the creature.
 */
import type { EncounterGuide } from '@ronnage/content-schema';
import type { OwnEncounter } from '../encounters/encounter-store';
import { formatClock, type EventText } from './event-banner-model';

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

/** The clock stands there only in the last minute (ms): before it nobody is in a hurry. */
export const LAST_MS = 60_000;

/** `break` = the cast runs that somebody has to break: it wins over everything. */
export type EncounterBannerTone = 'plain' | 'rises' | 'break' | 'time';

export interface EncounterBannerView {
  readonly label: EventText;
  readonly title: EventText;
  readonly phase: number;
  readonly phases: number;
  readonly tone: EncounterBannerTone;
  /** Null = the name of the phase says enough. */
  readonly status: EventText | null;
}

export function encounterBannerView(
  own: OwnEncounter | null,
  guide: readonly EncounterGuide[],
  /** The creature casts something that can be broken. */
  gold: boolean,
  nowMs: number,
): EncounterBannerView | null {
  const encounter = own && guide.find(({ id }) => id === own.id);
  if (!own || !encounter) return null;
  const { endsAtMs, fightsAtMs, hurried, phase, phases } = own;
  const here = encounter.phases[phase - 1];
  const base = {
    label: { key: encounter.nameKey },
    title: { key: here?.nameKey ?? encounter.nameKey },
    phase,
    phases,
  };
  if (nowMs < fightsAtMs) return { ...base, tone: 'rises', status: { key: ENCOUNTER_KEYS.rises } };
  if (gold) return { ...base, tone: 'break', status: { key: ENCOUNTER_KEYS.break } };
  const leftMs = endsAtMs - nowMs;
  if (leftMs <= LAST_MS) {
    const status = { key: ENCOUNTER_KEYS.timeLeft, params: { time: formatClock(leftMs) } };
    return { ...base, tone: 'time', status };
  }
  const hint = here && Object.hasOwn(ENCOUNTER_KEYS.hints, here.id) ? here.id : null;
  const key = hurried ? ENCOUNTER_KEYS.hurried : hint && ENCOUNTER_KEYS.hints[hint]!;
  return { ...base, tone: 'plain', status: key ? { key } : null };
}
