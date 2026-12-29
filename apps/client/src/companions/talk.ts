/**
 * D2 (docs/modules/client-companions.md): what the companion says, and when. Pure: time, chance and what is around are handed in. Time is that of the clock on the
 * wall (epoch ms), because an evening goes on through a reload: which line was said when stays in the browser.
 *
 * Three kinds of lines: an ANSWER to something he or his friend did comes at once; an OCCASION (his friend sat down, a narrow fight is won) goes first as soon as
 * it is his turn, or never; the rest is whatever fits the place best. What is worth a word most (a narrow fight, a new level, back on his feet) does not wait for
 * his turn, only for a little quiet. No line comes twice an evening, and what was said on an earlier one waits until nothing new is left. Only the pebble, which
 * nobody understands without a word, may repeat itself sooner. K1: he gives something to eat up to six times a minute, so only every tenth minute comes with a word.
 */
import type {
  COMPANION_ANSWERS,
  CompanionLine,
  CompanionRules,
  WeatherKind,
} from '@ronnage/content-schema';

export type CompanionAnswer = (typeof COMPANION_ANSWERS)[number];
export type CompanionOccasion = 'sits' | 'narrow' | 'level' | 'got_up' | 'brings';

/** The story of his friend, for `when` of a line. */
export interface TalkFriend {
  readonly level: number;
  isDone(questId: string): boolean;
  isOpen(questId: string): boolean;
}

/** What is there now. */
export interface TalkAround {
  /** Every area of the zone that contains the place. */
  readonly areas: ReadonlySet<string>;
  /** Kinds of creatures alive within `sight_m`. */
  readonly mobs: ReadonlySet<string>;
  readonly weather: WeatherKind | null;
  /** 0 to 24 of the day of the game, null = unknown. */
  readonly hour: number | null;
}

export interface CompanionTalkOptions {
  readonly lines: readonly CompanionLine[];
  readonly rules: Pick<
    CompanionRules['talk'],
    'gap_s' | 'late_gap_s' | 'late_after_s' | 'evening_s' | 'pebble_again_s' | 'remember_days'
  >;
  /** K1: words to food of one kind at most so often (s). */
  readonly foodWordsEveryS?: number | undefined;
  readonly random: () => number;
  /** What this browser remembers of the last evenings; null = nothing. */
  readonly store: Pick<Storage, 'getItem' | 'setItem'> | null;
  readonly key: string;
}

/** What he does with his hands, or leaves: a word to it is no talk, and shall not silence him for long. */
export const WORK: ReadonlySet<CompanionLine['on']> = new Set(['pebble', 'bun', 'loaf', 'watches']);
/** An occasion waits this long for his turn (ms). */
export const OCCASION_MS = 20_000;
/** These are what he is there for: they wait longer, nothing smaller takes their place, and they need no turn, only so much time since his last words (ms). */
const WORTHY: ReadonlySet<CompanionOccasion> = new Set(['narrow', 'level', 'got_up']);
export const WORTHY_MS = 45_000;
export const SOON_MS = 20_000;
const DAY_MS = 86_400_000;
/** `gap_s` is the least; he takes up to this share more, or he would talk like a clock. */
const LATER = 0.5;
/** Said in the future: the clock of the computer was wrong. */
const CLOCK_MS = 60_000;

/** What fits best, first. */
const FIT: readonly CompanionLine['on'][] = ['creature', 'area', 'weather', 'hours', 'any'];

/** Hours of a day; `from` > `to` goes over midnight. Pure. */
export const isHour = (hour: number, from: number, to: number): boolean =>
  from <= to ? hour >= from && hour < to : hour >= from || hour < to;

const some = (wanted: readonly string[], there: ReadonlySet<string>): boolean =>
  wanted.some((one) => there.has(one));

function fits(line: CompanionLine, around: TalkAround): boolean {
  switch (line.on) {
    case 'any':
      return true;
    case 'area':
      return some(line.areas, around.areas);
    case 'creature':
      return some(line.mobs, around.mobs);
    case 'weather':
      return around.weather !== null && line.weather.includes(around.weather);
    case 'hours':
      return around.hour !== null && isHour(around.hour, line.from, line.to);
    default:
      return false;
  }
}

function holds({ when }: CompanionLine, friend: TalkFriend): boolean {
  if (!when) return true;
  const { max_level, min_level, quest_done, quest_open } = when;
  return (
    (min_level === undefined || friend.level >= min_level) &&
    (max_level === undefined || friend.level <= max_level) &&
    (quest_done === undefined || friend.isDone(quest_done)) &&
    (quest_open === undefined || friend.isOpen(quest_open))
  );
}

export class CompanionTalk {
  /** Line → when it was said last. */
  private readonly said = new Map<string, number>();
  private readyMs = 0;
  /** His last words. */
  private lastMs = Number.NEGATIVE_INFINITY;
  private occasion: { readonly kind: CompanionOccasion; readonly atMs: number } | null = null;

  constructor(
    private readonly options: CompanionTalkOptions,
    nowMs: number,
  ) {
    this.remember(nowMs);
  }

  /** At once, whatever the pause says; null = he has said everything he has to say about that. `refusal` = which ground he refuses. */
  answer(
    kind: CompanionAnswer,
    friend: TalkFriend,
    nowMs: number,
    refusal?: string,
  ): CompanionLine | null {
    const lines = this.options.lines.filter(
      (line) => line.on === kind && (line.on !== 'refuses' || line.refusal === refusal),
    );
    if ((kind === 'bun' || kind === 'loaf') && this.saidOf(lines, nowMs)) return null;
    return this.say(this.fresh(lines, friend, nowMs), nowMs);
  }

  /** K1: words to this kind of food were heard a while ago. */
  private saidOf(lines: readonly CompanionLine[], nowMs: number): boolean {
    const restMs = (this.options.foodWordsEveryS ?? 0) * 1000;
    return lines.some(({ id }) => nowMs - (this.said.get(id) ?? -Infinity) < restMs);
  }

  /** Something worth a word happened; a later one takes its place, unless it matters less. */
  happened(kind: CompanionOccasion, nowMs: number): void {
    if (this.waiting(nowMs, true) && !WORTHY.has(kind)) return;
    this.occasion = { kind, atMs: nowMs };
  }

  /** It is his turn: `next` may have something. */
  isDue(nowMs: number): boolean {
    return (
      nowMs >= this.readyMs ||
      (nowMs - this.lastMs >= SOON_MS && this.waiting(nowMs, true) !== null)
    );
  }

  /** The occasion that is no old news yet; `worthy` = only one that matters most. */
  private waiting(nowMs: number, worthy = false): CompanionOccasion | null {
    if (!this.occasion) return null;
    const { atMs, kind } = this.occasion;
    const isWorthy = WORTHY.has(kind);
    if (worthy && !isWorthy) return null;
    return nowMs - atMs <= (isWorthy ? WORTHY_MS : OCCASION_MS) ? kind : null;
  }

  /** His turn, and nothing is in the way: the best line, null = nothing fits. */
  next(around: () => TalkAround, friend: TalkFriend, nowMs: number): CompanionLine | null {
    if (!this.isDue(nowMs)) return null;
    const { lines } = this.options;
    const occasion = this.waiting(nowMs);
    this.occasion = null;
    if (occasion) {
      const about = lines.filter(({ on }) => on === occasion);
      const line = this.say(this.fresh(about, friend, nowMs), nowMs);
      if (line) return line;
    }
    // He was let in before his turn only for that.
    if (nowMs < this.readyMs) return null;
    const now = around();
    const left = this.fresh(
      lines.filter((line) => fits(line, now)),
      friend,
      nowMs,
    );
    // Something new about nothing is better than yesterday's word about the same fox.
    const unsaid = left.filter(({ id }) => !this.said.has(id));
    const pool = unsaid.length > 0 ? unsaid : left;
    const on = FIT.find((kind) => pool.some((line) => line.on === kind));
    return on
      ? this.say(
          pool.filter((line) => line.on === on),
          nowMs,
        )
      : null;
  }

  private fresh(
    lines: readonly CompanionLine[],
    friend: TalkFriend,
    nowMs: number,
  ): CompanionLine[] {
    const { evening_s, pebble_again_s } = this.options.rules;
    return lines.filter((line) => {
      const said = this.said.get(line.id);
      const restS = line.on === 'pebble' ? pebble_again_s : evening_s;
      return (said === undefined || nowMs - said >= restS * 1000) && holds(line, friend);
    });
  }

  /** One of these: said longest ago, chance decides among equals (most were never said). */
  private say(lines: readonly CompanionLine[], nowMs: number): CompanionLine | null {
    const saidMs = ({ id }: CompanionLine) => this.said.get(id) ?? Number.NEGATIVE_INFINITY;
    const oldest = Math.min(...lines.map(saidMs));
    const equal = lines.filter((line) => saidMs(line) === oldest);
    const line =
      equal[Math.min(equal.length - 1, Math.floor(this.options.random() * equal.length))];
    if (!line) return null;
    this.said.set(line.id, nowMs);
    this.lastMs = nowMs;
    // A pebble is work, not a talk: whoever needs one a minute shall hear something else too.
    if (WORK.has(line.on)) this.readyMs = Math.max(this.readyMs, nowMs + SOON_MS);
    else this.pause(nowMs);
    this.keep(nowMs);
    return line;
  }

  private pause(fromMs: number): void {
    const { random, rules } = this.options;
    const { evening_s, gap_s, late_after_s, late_gap_s } = rules;
    const tonight = [...this.said.values()].filter((atMs) => fromMs - atMs < evening_s * 1000);
    const isLate = fromMs - Math.min(fromMs, ...tonight) >= late_after_s * 1000;
    this.readyMs = fromMs + (isLate ? late_gap_s : gap_s) * 1000 * (1 + LATER * random());
  }

  private remember(nowMs: number): void {
    const { key, lines, store } = this.options;
    let last = 0;
    try {
      const record: unknown = JSON.parse(store?.getItem(key) ?? 'null');
      if (typeof record !== 'object' || record === null) return;
      for (const [id, atMs] of Object.entries(record)) {
        if (typeof atMs !== 'number' || !(atMs <= nowMs + CLOCK_MS)) continue;
        if (!this.isRemembered(atMs, nowMs)) continue;
        if (!lines.some((line) => line.id === id)) continue;
        this.said.set(id, atMs);
        last = Math.max(last, atMs);
      }
    } catch {
      // Somebody else wrote there: a new evening.
    }
    if (last > 0) {
      this.lastMs = last;
      this.pause(last);
    }
  }

  private isRemembered(atMs: number, nowMs: number): boolean {
    return nowMs - atMs < this.options.rules.remember_days * DAY_MS;
  }

  private keep(nowMs: number): void {
    const { key, store } = this.options;
    const kept = [...this.said].filter(([, atMs]) => this.isRemembered(atMs, nowMs));
    const record = Object.fromEntries(kept);
    try {
      store?.setItem(key, JSON.stringify(record));
    } catch {
      // A full storage: only this visit remembers.
    }
  }
}
