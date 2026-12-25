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

/** The server says how much and how long, not from which skill: the shortest shield of the class that can last as long. */
function sourceOf(
  catalog: SkillCatalog | null,
  classId: string | undefined,
  remainingMs: number,
): Pick<ShieldView, 'skillId' | 'totalMs'> {
  const all = (catalog?.classes[classId ?? ''] ?? []).flatMap((skillId) => {
    const effect = skillOf(catalog, skillId)?.effects.find(({ kind }) => kind === 'shield');
    return effect?.kind === 'shield' ? [{ skillId, totalMs: effect.durationS * 1000 }] : [];
  });
  all.sort((a, b) => a.totalMs - b.totalMs);
  return (
    all.find(({ totalMs }) => totalMs >= remainingMs) ??
    all.at(-1) ?? { skillId: null, totalMs: remainingMs }
  );
}

export class Shield {
  private points = 0;
  private endsAtMs = 0;
  private source: Pick<ShieldView, 'skillId' | 'totalMs'> = NONE;

  constructor(
    private readonly catalog: SkillCatalog | null = null,
    private readonly classId?: string,
  ) {}

  /** Answers whether a new one has just closed round the character (and was not only told again, or worn down). */
  set({ shield, remainingMs }: ShieldStateMessage, nowMs: number): boolean {
    const more = shield > this.at(nowMs).points;
    this.points = shield;
    this.endsAtMs = nowMs + remainingMs;
    if (!more) return false;
    this.source = sourceOf(this.catalog, this.classId, remainingMs);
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
