/** R2.1: the own shield (`shield_state`): it lies on top of the health and takes damage first. Pure, the time is passed in. */
import type { SkillCatalog } from '@ronnage/content-schema';
import type { ShieldStateMessage } from '@ronnage/protocol';
import { skillOf } from '../skills/catalog';

export interface ShieldView {
  /** Damage it still takes, 0 = there is none. */
  readonly points: number;
  readonly remainingMs: number;
  /** The skill it comes from, null = no skill of the class gives one. */
  readonly skillId: string | null;
  /** Its whole length (ms). */
  readonly totalMs: number;
}
const NONE: ShieldView = { points: 0, remainingMs: 0, skillId: null, totalMs: 0 };
/** One that has just begun is told so soon after (ms). */
const FRESH_MS = 700;

type Source = Pick<ShieldView, 'skillId' | 'totalMs'>;

/** Shields among these skills, the shortest first. */
function shieldsOf(catalog: SkillCatalog | null, skillIds: readonly string[]): Source[] {
  return skillIds
    .flatMap((skillId) => {
      const effect = skillOf(catalog, skillId)?.effects.find(({ kind }) => kind === 'shield');
      return effect?.kind === 'shield' ? [{ skillId, totalMs: effect.durationS * 1000 }] : [];
    })
    .sort((a, b) => a.totalMs - b.totalMs);
}

/**
 * The server says how much and how long, not from which skill: the shortest shield of the class that can last as long. R3: one of a friend
 * where none of the own ones would have just begun.
 */
function sourceOf(own: readonly Source[], friends: readonly Source[], remainingMs: number): Source {
  const lasts = (all: readonly Source[]) => all.find(({ totalMs }) => totalMs >= remainingMs);
  const mine = lasts(own);
  const theirs = lasts(friends);
  const began = (one: Source | undefined) => !!one && one.totalMs - remainingMs < FRESH_MS;
  if (theirs && began(theirs) && !began(mine)) return theirs;
  return mine ?? own.at(-1) ?? theirs ?? { skillId: null, totalMs: remainingMs };
}

/** R3: what the own buttons are now, and the skills with which others may shield the character. */
export interface ShieldSkills {
  readonly own: () => readonly string[];
  readonly friends: readonly string[];
}

export class Shield {
  private points = 0;
  private endsAtMs = 0;
  private source: Source = NONE;
  private readonly friends: readonly Source[];

  constructor(
    private readonly catalog: SkillCatalog | null = null,
    private readonly skills: ShieldSkills = { own: () => [], friends: [] },
  ) {
    this.friends = shieldsOf(catalog, skills.friends);
  }

  /** Answers whether a new one has just closed round the character (and was not only told again, or worn down). */
  set({ shield, remainingMs }: ShieldStateMessage, nowMs: number): boolean {
    const more = shield > this.at(nowMs).points;
    this.points = shield;
    this.endsAtMs = nowMs + remainingMs;
    if (!more) return false;
    this.source = sourceOf(shieldsOf(this.catalog, this.skills.own()), this.friends, remainingMs);
    return this.source.totalMs - remainingMs < FRESH_MS;
  }

  /** `self`, another room, death: one that still holds is told again. */
  clear(): void {
    this.points = 0;
  }

  at(nowMs: number): ShieldView {
    const remainingMs = this.endsAtMs - nowMs;
    if (!(this.points > 0 && remainingMs > 0)) return NONE;
    return { points: this.points, remainingMs, ...this.source };
  }
}
