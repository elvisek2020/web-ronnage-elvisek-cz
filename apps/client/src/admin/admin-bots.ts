/**
 * M4.19 (docs/milestones/M4.19.md §4, docs/modules/client-admin.md): rules of the tab „Boti“ of „Správa
 * hry“. Pure. The panel shows what the server says (`gm_bots`) and sends whole wishes; what the admin
 * typed stays until it is sent, whatever comes meanwhile.
 */
import {
  BOTS_LIMITS,
  type BotsGmCommand,
  type BotsLoadStep,
  type GmBotsMessage,
  type GmBotsReport,
} from '@ronnage/protocol';
import type { Translate } from '../i18n/translator';
import { parseWholeNumber, type AdminText } from './admin-model';

export type BotsLifeCommand = Extract<BotsGmCommand, { cmd: 'bots_life' }>;
export type BotsLoadCommand = Extract<BotsGmCommand, { cmd: 'bots_load_start' }>;

const MINUTE = 60_000;

/** Lengths offered for a load test (minutes). */
export const LOAD_MINUTES: readonly number[] = [
  BOTS_LIMITS.minLoadMinutes,
  10,
  BOTS_LIMITS.defaultLoadMinutes,
  20,
  30,
  45,
  BOTS_LIMITS.maxLoadMinutes,
];

/** Automatic ends offered for the life (minutes from now). */
export const LIFE_ENDS: readonly number[] = [
  60,
  2 * 60,
  4 * 60,
  8 * 60,
  12 * 60,
  24 * 60,
  3 * 24 * 60,
  7 * 24 * 60,
  14 * 24 * 60,
  BOTS_LIMITS.maxLifeMinutes,
];

/** `keep` = the end that already runs, null = never. */
export type LifeEnd = number | 'keep' | null;

/** Most characters in the game, offered as one tap. */
export const MOST_PRESETS: readonly number[] = [10, 20, 30, 40, BOTS_LIMITS.maxBots];

/** What the form holds. */
export interface LifeDraft {
  /** The most characters in the game, people and bots together, as typed. */
  readonly count: string;
  readonly allDay: boolean;
  readonly from: number;
  readonly to: number;
  /** Chosen regions in the order of the zone; empty = by the level of the bot. */
  readonly regions: readonly string[];
  readonly end: LifeEnd;
}

/** Shown when nothing was ever set: a few travellers during the day. */
const FIRST_COUNT = 15;
const FIRST_HOURS = { from: 8, to: 23 };

export function lifeDraftOf({ life }: Pick<GmBotsMessage, 'life'>): LifeDraft {
  const { from, to } = life.hours ?? FIRST_HOURS;
  const untouched = !life.on && life.count === 0;
  return {
    count: String(untouched ? FIRST_COUNT : life.count),
    allDay: life.hours === null && !untouched,
    from,
    to,
    regions: life.regions,
    end: life.on && life.remainingMs !== null ? 'keep' : null,
  };
}

export const sameLife = (a: LifeDraft, b: LifeDraft): boolean =>
  a.count.trim() === b.count.trim() &&
  a.allDay === b.allDay &&
  (a.allDay || (a.from === b.from && a.to === b.to)) &&
  a.end === b.end &&
  a.regions.length === b.regions.length &&
  a.regions.every((id) => b.regions.includes(id));

/** The whole wish as one command, or why it cannot be sent. */
export function lifeCommand(
  draft: LifeDraft,
  status: Pick<GmBotsMessage, 'life'>,
  on: boolean,
): { ok: true; payload: BotsLifeCommand } | { ok: false; error: AdminText } {
  const count = parseWholeNumber(draft.count, 1, BOTS_LIMITS.maxBots);
  if (count === null) {
    return {
      ok: false,
      error: { key: 'ui.admin.invalid_number', params: { min: 1, max: BOTS_LIMITS.maxBots } },
    };
  }
  if (!draft.allDay && draft.from === draft.to) {
    return { ok: false, error: { key: 'ui.admin.bots.hours_same' } };
  }
  const { remainingMs } = status.life;
  // A running end goes back as what is left of it; one that just passed is one more minute.
  const left = remainingMs === null ? null : Math.max(1, Math.ceil(remainingMs / MINUTE));
  return {
    ok: true,
    payload: {
      cmd: 'bots_life',
      on,
      count,
      hours: draft.allDay ? null : { from: draft.from, to: draft.to },
      regions: [...draft.regions],
      minutes: draft.end === 'keep' ? left : draft.end,
    },
  };
}

/** The same wish switched off: what was set stays for the next time. */
export function lifeOffCommand({ life }: Pick<GmBotsMessage, 'life'>): BotsLifeCommand {
  const { count, hours, regions } = life;
  return { cmd: 'bots_life', on: false, count, hours, regions: [...regions], minutes: null };
}

/** New bots start on the first level and hunt at most this high. */
const BEGINNER_PREY = 2;

/** Nothing for beginners in any chosen region: such bots would only stand around in settlements. */
export const nothingForBeginners = (
  { regions }: Pick<GmBotsMessage, 'regions'>,
  chosen: readonly string[],
): boolean =>
  chosen.length > 0 &&
  !regions.some(({ id, minLevel }) => chosen.includes(id) && minLevel <= BEGINNER_PREY);

/** `count` as typed; null when it is not a number the server takes. */
export function loadCommand(count: string, minutes: number): BotsLoadCommand | null {
  const bots = parseWholeNumber(count, BOTS_LIMITS.minLoadBots, BOTS_LIMITS.maxBots);
  return bots === null ? null : { cmd: 'bots_load_start', count: bots, minutes };
}

/** `4:05`, `1:02:03`: time left of a test. */
export function clockText(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const two = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = `${hours > 0 ? two(minutes) : minutes}:${two(total % 60)}`;
  return hours > 0 ? `${hours}:${rest}` : rest;
}

/** Time left of the life, to the minute. */
export function leftText(ms: number): AdminText {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE));
  return {
    key: 'ui.admin.bots.life_left',
    params: {
      days: Math.floor(minutes / 1440),
      hours: Math.floor((minutes % 1440) / 60),
      minutes: minutes % 60,
    },
  };
}

export const endLabel = (minutes: number): AdminText =>
  minutes >= 1440
    ? { key: 'ui.admin.bots.ends_days', params: { count: minutes / 1440 } }
    : { key: 'ui.admin.bots.ends_hours', params: { count: minutes / 60 } };

/** `count` one more or less, inside what the server takes; what cannot be read starts at the nearest end. */
export function steppedCount(count: string, by: 1 | -1): string {
  const { maxBots: max } = BOTS_LIMITS;
  const now = parseWholeNumber(count, 1, max) ?? (by > 0 ? 0 : max + 1);
  return String(Math.min(max, Math.max(1, now + by)));
}

/** People, bots and free places, one by one: a picture of the number the admin set. */
export type Seat = 'person' | 'bot' | 'coming' | 'free';
/** A test or a crowd of people goes over the number: the picture ends somewhere. */
const MOST_SEATS = 60;

export function seatsOf(status: GmBotsMessage): Seat[] {
  const { life, load, online, wanted, people = 0 } = status;
  const most = life.on && !load ? life.count : 0;
  const bots = people + online;
  const coming = load ? 0 : Math.max(0, wanted - online);
  return Array.from({ length: Math.min(MOST_SEATS, Math.max(most, bots + coming)) }, (_, i) =>
    i < people ? 'person' : i < bots ? 'bot' : i < bots + coming ? 'coming' : 'free',
  );
}

/** „Ve hře 3 lidé a 27 botů“. */
export const nowText = ({ people = 0, online }: GmBotsMessage): AdminText => ({
  key: 'ui.admin.bots.now',
  params: { people, bots: online },
});

/** When the bots come back after „Začít znovu“: by themselves, in their hours, or only when the admin lets them in. */
export const backOf = ({ life }: Pick<GmBotsMessage, 'life'>): 'soon' | 'asleep' | 'off' =>
  !life.on ? 'off' : life.awake ? 'soon' : 'asleep';

/** What is happening right now and why, in whole sentences; the first one is the most important. */
export function storyOf(status: GmBotsMessage): AdminText[] {
  const { life, load, moving, wanted, people = 0, kept = 0, resetting } = status;
  const say = (key: string, params?: Record<string, number | string>): AdminText => ({
    key: `ui.admin.bots.story_${key}`,
    ...(params ? { params } : {}),
  });
  if (resetting) return [say('resetting', { back: backOf(status) })];
  if (load) return [say(life.on ? 'test_over_life' : 'test')];
  // They come and go one by one: without the time the numbers look broken for minutes.
  const way = moving && say(moving.to, { minutes: Math.max(1, Math.ceil(moving.etaMs / MINUTE)) });
  if (!life.on) return way ? [way] : [say('off')];
  if (!life.awake && life.hours) {
    return [say('asleep', { ...life.hours }), ...(way ? [way] : [])];
  }
  const places = kept > 0 ? [say('kept', { count: kept })] : [];
  if (way) return [way, ...places];
  if (wanted === 0) return [say(people >= life.count ? 'only_people' : 'waiting'), ...places];
  return kept > 0 ? places : [say('full')];
}

/** „Kdy a kde“ in one line, so that it may stay folded. */
export function whenWhereText(draft: LifeDraft, t: Translate, names: readonly string[]): string {
  const bots = 'ui.admin.bots';
  const { allDay, from, to, end } = draft;
  return [
    allDay ? t(`${bots}.hours_all`) : t(`${bots}.when_hours`, { from, to }),
    names.length > 0 ? names.join(', ') : t(`${bots}.regions_all`),
    end === null ? t(`${bots}.when_no_end`) : t(`${bots}.when_end`),
  ].join(' · ');
}

export const stepText = ({ place, count }: Pick<BotsLoadStep, 'place' | 'count'>): AdminText => ({
  key: `ui.admin.bots.step_${place}`,
  params: { count },
});

/** How the service is, as a chip: its words and whether something is wrong. */
export function serviceText({ service }: Pick<GmBotsMessage, 'service'>): {
  text: AdminText;
  tone: 'ok' | 'quiet' | 'active';
} {
  const { state, lastContactMs } = service;
  return {
    text: {
      key: `ui.admin.bots.service_${state}`,
      params: { seconds: Math.round((lastContactMs ?? 0) / 1000) },
    },
    tone: state === 'ok' ? 'ok' : state === 'none' ? 'quiet' : 'active',
  };
}

// --- reports --------------------------------------------------------------------------------------

/** Share of the time a tick has; from here on the server is close to its limit. */
const NEAR_LIMIT = 0.8;

/** From here on „with a reserve“ is not true any more. */
const HALF = 0.5;

/** The step whose ticks took most of their time. */
const hardestOf = (steps: readonly BotsLoadStep[]): BotsLoadStep | undefined =>
  steps.reduce<BotsLoadStep | undefined>(
    (worst, step) => (worst && worst.tickP99Ms >= step.tickP99Ms ? worst : step),
    undefined,
  );

/**
 * What the numbers mean, in whole sentences: did the server cope, with what reserve, and what makes the
 * answer weaker (the test ended early, not all bots came).
 */
export function reportVerdict(report: GmBotsReport, t: Translate): string {
  const { steps, budgetMs, outcome, count } = report;
  // The guard speaks about the step it ended in, also when no bot was there yet.
  const hardest =
    outcome === 'guard' ? steps.at(-1) : hardestOf(steps.filter((step) => step.count > 0));
  if (!hardest) return t('ui.admin.bots.verdict_nothing');
  if (hardest.count === 0) return t('ui.admin.bots.verdict_alone');
  const share = hardest.tickP99Ms / budgetMs;
  const kind =
    outcome === 'guard' || share >= 1
      ? 'over'
      : share >= NEAR_LIMIT
        ? 'near'
        : share >= HALF
          ? 'enough'
          : 'reserve';
  const label = stepText(hardest);
  const joined = Math.max(...steps.map((step) => step.joined));
  // The most a step wanted: a test that ended early never asked for all of them.
  const wanted = Math.max(...steps.map((step) => step.count));
  return [
    t(`ui.admin.bots.verdict_${kind}`, {
      step: t(label.key, label.params),
      pct: Math.max(1, Math.round(share * 100)),
    }),
    joined < wanted && t('ui.admin.bots.verdict_joined', { joined, count: wanted }),
    outcome !== 'finished' &&
      outcome !== 'guard' &&
      wanted < count &&
      t('ui.admin.bots.verdict_early', { count }),
  ]
    .filter(Boolean)
    .join(' ');
}

export interface ReportCell {
  readonly column: string;
  readonly text: string;
  /** Close to or over the limit of a tick (or an error). */
  readonly bad?: 'near' | 'over';
}

/** One step of a test as cells in the order of the table. */
export function reportCells(step: BotsLoadStep, budgetMs: number, t: Translate): ReportCell[] {
  const tick = (column: string, value: number): ReportCell => ({
    column,
    text: t('ui.admin.bots.ms', { value }),
    ...(value >= budgetMs
      ? { bad: 'over' as const }
      : value >= budgetMs * NEAR_LIMIT
        ? { bad: 'near' as const }
        : {}),
  });
  const plain = (column: string, key: string, value: number): ReportCell => ({
    column,
    text: t(`ui.admin.bots.${key}`, { value }),
  });
  const label = stepText(step);
  return [
    { column: 'step', text: t(label.key, label.params) },
    { column: 'joined', text: String(step.joined) },
    tick('tick', step.tickMeanMs),
    tick('p95', step.tickP95Ms),
    tick('p99', step.tickP99Ms),
    tick('max', step.tickMaxMs),
    plain('cpu', 'percent', step.cpuPct),
    plain('memory', 'megabytes', step.rssMb),
    plain('loop', 'ms', step.loopP99Ms),
    plain('messages', 'per_second', step.msgsInPerS),
    {
      column: 'errors',
      text: String(step.errors),
      ...(step.errors > 0 ? { bad: 'near' as const } : {}),
    },
  ];
}

export const REPORT_COLUMNS = [
  'step',
  'joined',
  'tick',
  'p95',
  'p99',
  'max',
  'cpu',
  'memory',
  'loop',
  'messages',
  'errors',
] as const;

/** „Zkopírovat jako text“: a head and lines with tabs (a table in any spreadsheet). No names. */
export function reportText(report: GmBotsReport, t: Translate): string {
  const { startedAt, count, minutes, outcome, serverVersion, budgetMs, steps } = report;
  return [
    [
      t('ui.admin.bots.load'),
      t('ui.admin.bots.report_title', { at: startedAt, count }),
      t('ui.admin.bots.load_minutes_value', { count: minutes }),
    ].join(', '),
    t('ui.admin.bots.outcome', { outcome }),
    reportVerdict(report, t),
    t('ui.admin.bots.report_version', { version: serverVersion }),
    t('ui.admin.bots.budget_hint', { budget: budgetMs }),
    REPORT_COLUMNS.map((column) => t(`ui.admin.bots.col_${column}`)).join('\t'),
    ...steps.map((step) =>
      reportCells(step, budgetMs, t)
        .map(({ text }) => text)
        .join('\t'),
    ),
  ].join('\n');
}
