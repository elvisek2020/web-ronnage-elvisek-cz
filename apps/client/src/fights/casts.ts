/**
 * R2.1 (docs/milestones/R2.md §6): who casts what. The state says only „casts this now“ and „casts nothing“; whether the cast can
 * be interrupted is known by the catalog, and that somebody broke it by what else the server says in the same step: the blow of
 * an interrupt, and either the mark of the cast that was `cancelled` or a cast much shorter than it should be. Pure, the time
 * is passed in.
 */
import type { SkillCatalog } from '@ronnage/content-schema';
import type { CombatEventMessage, GroundMarkResult } from '@ronnage/protocol';
import { Signal } from '../host/signal';
import { skillOf } from '../skills/catalog';
import type { GroundMark } from './ground-marks';

export interface Cast {
  readonly skillId: string;
  /** Whole length (ms). */
  readonly castMs: number;
  readonly seenAtMs: number;
  /** Gold: a skill with `interrupt` breaks it. Else grey. */
  readonly interruptible: boolean;
}

/** One that was broken by an interrupt. */
export interface BrokenCast extends Cast {
  readonly atMs: number;
}

/**
 * Gone this much before its end (ms) is „before its time“: the state comes once a tick, the network shakes it. Whoever sees
 * the mark of the cast knows it to the last moment (`markEnded`).
 */
export const EARLY_MS = 150;
/** The blow that broke it and its end in the state come within this time (ms), either first. */
const TOGETHER_MS = 400;
/** A bar from the state stays full this long after its end before it hides (ms): the state may lag a tick. */
const GRACE_MS = 300;
/** How long a broken one is news (ms). */
export const BROKEN_SHOW_MS = 900;

/** Does this skill break a cast that can be broken? */
export const breaksCasts = (catalog: SkillCatalog | null, skillId: string): boolean =>
  skillOf(catalog, skillId)?.effects.some(({ kind }) => kind === 'interrupt') === true;

/** What others may ask (`FIGHTS.casts`). */
export interface CastsView {
  /** What he casts now, null = nothing (or nothing that takes time). */
  of(entityId: number, nowMs: number): Cast | null;
  /** The cast of his that was broken a moment ago, null = none. */
  brokenOf(entityId: number, nowMs: number): BrokenCast | null;
  /** An own interrupt did nothing to the cast that runs, a moment ago. */
  held(entityId: number, nowMs: number): boolean;
  readonly broken: Signal<[entityId: number, cast: BrokenCast]>['on'];
}

export class Casts implements CastsView {
  private readonly running = new Map<number, Cast>();
  /** Casts that ended too early, and why nobody knows yet. */
  private readonly early = new Map<number, { readonly cast: Cast; readonly atMs: number }>();
  /** The last cast that ended, while its mark may still say how. */
  private readonly last = new Map<number, { readonly cast: Cast; readonly atMs: number }>();
  /** The last cast whose end is known: it was told broken, or its mark landed. */
  private readonly settled = new Map<number, Cast>();
  /** Who was struck by an interrupt, and when. */
  private readonly struck = new Map<number, number>();
  private readonly brokenNow = new Map<number, BrokenCast>();
  /** Grey casts that held against an own interrupt. */
  private readonly heldNow = new Map<number, BrokenCast>();
  private readonly brokenSignal = new Signal<[entityId: number, cast: BrokenCast]>();
  readonly broken = this.brokenSignal.on;

  constructor(private readonly catalog: SkillCatalog | null) {}

  /** The state of somebody in sight. Answers what is new: he `began` or `ended` a cast, or null. */
  seen(
    { id, casting, castMs }: { id: number; casting: string; castMs: number },
    nowMs: number,
  ): 'began' | 'ended' | null {
    const before = this.running.get(id);
    if (casting === (before?.skillId ?? '')) return null;
    if (before) {
      this.last.set(id, { cast: before, atMs: nowMs });
      if (nowMs < before.seenAtMs + before.castMs - EARLY_MS) this.cutShort(id, before, nowMs);
    }
    if (casting === '') {
      this.running.delete(id);
      return 'ended';
    }
    const interruptible = skillOf(this.catalog, casting)?.interruptible === true;
    this.running.set(id, { skillId: casting, castMs, seenAtMs: nowMs, interruptible });
    return 'began';
  }

  /** `combat_events`: a blow that interrupts. */
  blows(events: readonly CombatEventMessage[], nowMs: number): void {
    for (const { dst, skill, miss, periodic, killed } of events) {
      // Whoever died of it did not lose a cast.
      if (skill === undefined || miss || killed || periodic === true) continue;
      if (!breaksCasts(this.catalog, skill)) continue;
      this.struck.set(dst, nowMs);
      this.compare(dst, nowMs);
    }
  }

  /** An own interrupt struck him. True = he casts something that nothing breaks. */
  resists(id: number, nowMs: number): boolean {
    const cast = this.of(id, nowMs);
    if (!cast || cast.interruptible) return false;
    this.heldNow.set(id, { ...cast, atMs: nowMs });
    return true;
  }

  held(id: number, nowMs: number): boolean {
    const held = this.heldNow.get(id);
    return (
      held !== undefined &&
      nowMs - held.atMs < BROKEN_SHOW_MS &&
      held.seenAtMs === this.running.get(id)?.seenAtMs
    );
  }

  /** The mark of a cast is over: `landed` = nobody broke it, `cancelled` = it did not come to its end, however late that was. */
  markEnded(
    { source, skillId, kind }: Pick<GroundMark, 'source' | 'skillId' | 'kind'>,
    result: GroundMarkResult,
    nowMs: number,
  ): void {
    if (kind !== 'warning') return;
    const running = this.running.get(source);
    const last = this.last.get(source);
    const ended = last && nowMs - last.atMs <= TOGETHER_MS ? last.cast : undefined;
    const cast = [running, ended].find((one) => one?.skillId === skillId);
    if (!cast) return;
    if (result === 'cancelled') return this.cutShort(source, cast, nowMs);
    this.settled.set(source, cast);
    if (this.early.get(source)?.cast === cast) this.early.delete(source);
  }

  gone(id: number): void {
    for (const map of this.all()) map.delete(id);
  }

  clear(): void {
    for (const map of this.all()) map.clear();
  }

  of(id: number, nowMs: number): Cast | null {
    const cast = this.running.get(id);
    if (!cast || cast.castMs <= 0) return null;
    return nowMs - cast.seenAtMs > cast.castMs + GRACE_MS ? null : cast;
  }

  brokenOf(id: number, nowMs: number): BrokenCast | null {
    const cast = this.brokenNow.get(id);
    return cast && nowMs - cast.atMs < BROKEN_SHOW_MS ? cast : null;
  }

  private all(): readonly Map<number, unknown>[] {
    return [
      this.running,
      this.early,
      this.last,
      this.settled,
      this.struck,
      this.brokenNow,
      this.heldNow,
    ];
  }

  private cutShort(id: number, cast: Cast, nowMs: number): void {
    if (this.settled.get(id) === cast) return;
    this.early.set(id, { cast, atMs: nowMs });
    this.compare(id, nowMs);
  }

  /** Both halves are there: it was broken. */
  private compare(id: number, nowMs: number): void {
    const early = this.early.get(id);
    const struckAtMs = this.struck.get(id);
    if (!early || struckAtMs === undefined || !early.cast.interruptible) return;
    if (Math.abs(early.atMs - struckAtMs) > TOGETHER_MS) return;
    this.early.delete(id);
    this.struck.delete(id);
    this.settled.set(id, early.cast);
    const cast: BrokenCast = { ...early.cast, atMs: nowMs };
    this.brokenNow.set(id, cast);
    this.brokenSignal.emit(id, cast);
  }
}
