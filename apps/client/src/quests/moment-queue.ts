/**
 * M6.1 (docs/milestones/M6-UI.md §11 U13, M6.1.md §9.7): one lane at the top centre for the name of a new
 * area, a discovery, a finished quest, a finished chapter and the end of the story (R2.4): at most one of them is visible. Everything
 * but an area takes the place of an area at once and never of another moment; more waiting quests are
 * joined to one. A discovered place is told once: its plain area banner is dropped. Pure, timers
 * injectable.
 */
export interface AreaMoment {
  kind: 'area';
  title: string;
  subtitle: string | null;
}
export interface DiscoveryMoment {
  kind: 'discovery';
  /** Localised name, the same as in the area banner of the place. */
  name: string;
}
export interface QuestMoment {
  kind: 'quest';
  questId: string;
  /** Finished quests this one also speaks for. */
  more: number;
}
export interface ChapterMoment {
  kind: 'chapter';
  chapterId: string;
}
/** R2.4: the last quest of the story has a page of its own instead of the end of its chapter. */
export interface FinaleMoment {
  kind: 'finale';
  questId: string;
  chapterId: string;
}
export type Moment = AreaMoment | DiscoveryMoment | QuestMoment | ChapterMoment | FinaleMoment;

/** How long each kind stays (ms); the area banner fades by itself a little earlier. */
export const MOMENT_MS: Readonly<Record<Moment['kind'], number>> = {
  area: 4_500,
  discovery: 5_100,
  quest: 5_000,
  chapter: 5_500,
  // Somebody reads a letter.
  finale: 11_000,
};
/** More waiting quests than this become one. */
const MAX_WAITING = 3;
/** An area that waited longer than this is old news (ms). */
const AREA_MAX_AGE_MS = 8_000;
/** The server finds a place and the client names its area within this time of each other (ms). */
const SAME_PLACE_MS = 10_000;

export interface MomentQueueOptions {
  show: (moment: Moment) => void;
  hide: (moment: Moment) => void;
  now?: () => number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export class MomentQueue {
  private current: Moment | null = null;
  private waiting: Exclude<Moment, AreaMoment>[] = [];
  private found: { name: string; atMs: number } | null = null;
  private area: { moment: AreaMoment; sinceMs: number } | null = null;
  private timer: unknown = null;
  private readonly now: () => number;
  private readonly setTimer: (run: () => void, ms: number) => unknown;
  private readonly clearTimer: (timer: unknown) => void;

  constructor(private readonly options: MomentQueueOptions) {
    this.now = options.now ?? (() => performance.now());
    this.setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms));
    this.clearTimer =
      options.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  }

  get visible(): Moment | null {
    return this.current;
  }

  push(moment: Moment): void {
    if (moment.kind === 'area') {
      const { found } = this;
      if (found?.name === moment.title && this.now() - found.atMs < SAME_PLACE_MS) return;
      this.area = { moment, sinceMs: this.now() };
      if (this.current === null || this.current.kind === 'area') this.next();
      return;
    }
    if (moment.kind === 'discovery') {
      this.found = { name: moment.name, atMs: this.now() };
      if (this.area?.moment.title === moment.name) this.area = null;
    }
    this.waiting.push(moment);
    this.join();
    if (this.current === null || this.current.kind === 'area') this.next();
  }

  /** Leaving the world, a new room. */
  clear(): void {
    this.waiting = [];
    this.area = null;
    this.found = null;
    this.stop();
  }

  private next(): void {
    this.stop();
    const quest = this.waiting.shift();
    const { area } = this;
    if (!quest) this.area = null;
    const moment =
      quest ?? (area && this.now() - area.sinceMs <= AREA_MAX_AGE_MS ? area.moment : null);
    if (!moment) return;
    this.current = moment;
    this.options.show(moment);
    this.timer = this.setTimer(() => {
      this.timer = null;
      this.next();
    }, MOMENT_MS[moment.kind]);
  }

  private stop(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
    const { current } = this;
    this.current = null;
    if (current) this.options.hide(current);
  }

  private join(): void {
    const quests = this.waiting.filter((moment) => moment.kind === 'quest');
    const [first] = quests;
    if (quests.length <= MAX_WAITING || !first) return;
    const joined: QuestMoment = {
      ...first,
      more: quests.reduce((sum, { more }) => sum + more + 1, -1),
    };
    this.waiting = [joined, ...this.waiting.filter((moment) => moment.kind !== 'quest')];
  }
}
