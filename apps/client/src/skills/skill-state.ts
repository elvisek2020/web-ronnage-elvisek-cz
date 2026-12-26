/**
 * M7 (docs/milestones/M7.md §9.2–§9.7): what the client knows about the own skills during one
 * world visit: known skills, the server-side hotbar, running cooldowns and the global cooldown,
 * the own cast and the active effects of the own character and of the target. Fed by the S→C
 * messages; times on the wire are relative (`remainingMs`), so each is anchored to the local
 * receive time and counted down here (no clock sync). Pure: the time is passed in.
 */
import type { SkillCatalog } from '@ronnage/content-schema';
import type {
  CastEndMessage,
  CastMessage,
  CooldownsMessage,
  EffectKind,
  EffectView,
  EffectsMessage,
  HotbarEntry,
  SkillApproachMessage,
} from '@ronnage/protocol';
import { composeSpeedMps } from '@ronnage/shared';
import { defaultHotbar, hotbarSlotsOf, skillOf } from './catalog';
import { HotbarOutbox, type HotbarSet } from './hotbar-outbox';

/** R3: a skill that had to wait at least this much longer (ms) was made ready, its time was not simply over. */
const READY_EARLY_MS = 700;

/** A running timer at some moment: what is left and the full length (ms). */
export interface Timer {
  remainingMs: number;
  totalMs: number;
}

/** A timer anchored to a local end time (`performance.now()` based). */
interface Anchored {
  endsAtMs: number;
  totalMs: number;
}

export interface ActiveEffect {
  skillId: string;
  kind: EffectKind;
  endsAtMs: number;
  totalMs: number;
  root: boolean;
  /** R2.1: no walking, blows or skills. */
  stagger?: true;
}

export interface OwnCast {
  skillId: string;
  targetId: number | null;
  startedAtMs: number;
  castMs: number;
}

/** A skill the server put on the bar by itself, and where (0-based place of the whole bar). */
export interface Arrival {
  skillId: string;
  place: number;
}

/** How long the "Přerušeno" state of the own cast bar stays (ms). */
export const CAST_INTERRUPTED_SHOW_MS = 900;

/**
 * M7 review fix (correctness-2): an own cast whose `cast_end` never came (lost while the socket
 * was down) counts as over this long after its planned end (ms), so the client never blocks
 * skills for the rest of the visit. The server's `cast_end` normally arrives within one tick.
 */
export const CAST_STALE_SLACK_MS = 2000;
/** The answer to a cast for oneself or a friend (`cast` or a refusal) is surely here after this long (ms). */
const AID_ANSWER_MS = 1000;

/**
 * §9.10: the speed the steering prediction uses, composed in the server's order by the shared
 * `composeSpeedMps` (effects × staff super mode × running, clamped; a malformed factor counts as
 * 1). `gmFactor` = `super_state.speedFactor` (M4.15, 1 = off).
 */
export function predictedSpeedMps(
  baseMps: number,
  runFactor: number,
  moveFactor: number,
  running: boolean,
  gmFactor = 1,
): number {
  return composeSpeedMps(baseMps, {
    effects: moveFactor,
    gm: gmFactor,
    locomotion: running ? runFactor : 1,
  });
}

/** Fraction 0..1 of a timer that is still left (0 for a finished or malformed one). */
export function timerFraction(timer: Timer | null): number {
  if (!timer || !(timer.totalMs > 0) || !(timer.remainingMs > 0)) return 0;
  return Math.min(timer.remainingMs / timer.totalMs, 1);
}

function timerAt(anchored: Anchored | undefined | null, nowMs: number): Timer | null {
  if (!anchored) return null;
  const remainingMs = anchored.endsAtMs - nowMs;
  return remainingMs > 0 ? { remainingMs, totalMs: anchored.totalMs } : null;
}

export class SkillClientState {
  /** Ids from the last `skills` (null before the first one in this room). */
  known: string[] | null = null;
  /** True once a `hotbar` arrived in this room. */
  hotbarFromServer = false;
  /** The bar and its changes without an answer (M4.16). */
  private readonly bar: HotbarOutbox;
  /** Skills that lay on the bar in this room: whatever else comes with a `hotbar` was put there by the server. */
  private readonly seen = new Set<string>();
  /** M4.16: the character walks into range for this skill, null = it does not. */
  approach: SkillApproachMessage['approach'] = null;
  /** The own cast (null = none), and a recently interrupted one for the "Přerušeno" flash. */
  cast: OwnCast | null = null;
  interrupted: { skillId: string; atMs: number } | null = null;
  /** When a cast for oneself or a friend was asked for (`skill_use` went out). */
  aidAskedMs = Number.NEGATIVE_INFINITY;
  /** Own `effects.moveFactor` (1 = none). */
  moveFactor = 1;
  private gcd: Anchored | null = null;
  private readonly cooldowns = new Map<string, Anchored>();
  private readonly effects = new Map<number, ActiveEffect[]>();

  constructor(
    readonly catalog: SkillCatalog | null,
    readonly classId: string | undefined,
  ) {
    this.bar = new HotbarOutbox(defaultHotbar(catalog, classId));
  }

  /** The bar shown now: the server's `hotbar` (the class default until it arrives) + own changes. */
  get hotbar(): readonly (HotbarEntry | null)[] {
    return this.bar.shown;
  }

  get slotCount(): number {
    return hotbarSlotsOf(this.catalog);
  }

  /** A new room (spawn, takeover, reconnection): everything comes again from the server. */
  resetRoom(): void {
    this.known = null;
    this.bar.reset(defaultHotbar(this.catalog, this.classId));
    this.hotbarFromServer = false;
    this.seen.clear();
    this.approach = null;
    this.cast = null;
    this.interrupted = null;
    this.aidAskedMs = Number.NEGATIVE_INFINITY;
    this.moveFactor = 1;
    this.gcd = null;
    this.cooldowns.clear();
    this.effects.clear();
  }

  /**
   * `skills`: stores the list and returns the ids learned since the previous list of this room
   * (none for the first list: that is the state after spawn, not a level-up).
   */
  setKnown(known: readonly string[]): string[] {
    const before = this.known;
    this.known = [...known];
    if (!this.hotbarFromServer) {
      this.bar.assume(defaultHotbar(this.catalog, this.classId, this.known));
    }
    return before === null ? [] : known.filter((id) => !before.includes(id));
  }

  /**
   * `hotbar`: exactly `slotCount` entries (missing ones empty, extra ones dropped). Returns the skills that came to it by
   * themselves (R2.1, new ones of a level); none for the first bar of a room.
   */
  setHotbar(slots: readonly (HotbarEntry | null)[]): Arrival[] {
    const count = this.slotCount;
    const next: (HotbarEntry | null)[] = [];
    for (let i = 0; i < count; i += 1) next.push(slots[i] ?? null);
    this.bar.confirm(next);
    const arrived: Arrival[] = [];
    next.forEach((entry, place) => {
      if (entry?.type !== 'skill' || this.seen.has(entry.id)) return;
      if (this.hotbarFromServer) arrived.push({ skillId: entry.id, place });
      this.seen.add(entry.id);
    });
    this.hotbarFromServer = true;
    return arrived;
  }

  /** `hotbar_rejected`: that change is taken back. */
  hotbarRejected(slot: number): void {
    this.bar.reject(slot);
  }

  /** M4.16: own changes: shown at once, sent by `flushHotbar`. */
  changeHotbar(sets: readonly HotbarSet[]): void {
    for (const { entry } of sets) if (entry?.type === 'skill') this.seen.add(entry.id);
    this.bar.push(sets);
  }

  /** M4.16: sends what the server's budget allows; ms until the next call, null = nothing left. */
  flushHotbar(nowMs: number, send: (set: HotbarSet) => boolean): number | null {
    return this.bar.flush(nowMs, send);
  }

  /**
   * `cooldowns`: a full snapshot replaces the previous one. Returns the skills that are ready although they had to wait on (R3, an effect
   * `ready`), without those whose time was over anyway (`READY_EARLY_MS`).
   */
  setCooldowns(message: CooldownsMessage, nowMs: number): string[] {
    const waited = [...this.cooldowns].filter(
      ([, { endsAtMs }]) => endsAtMs - nowMs > READY_EARLY_MS,
    );
    this.cooldowns.clear();
    for (const entry of message.entries) {
      if (entry.remainingMs > 0) {
        this.cooldowns.set(entry.skillId, {
          endsAtMs: nowMs + entry.remainingMs,
          totalMs: entry.totalMs,
        });
      }
    }
    this.gcd =
      message.gcdMs > 0 ? { endsAtMs: nowMs + message.gcdMs, totalMs: message.gcdTotalMs } : null;
    return waited.map(([skillId]) => skillId).filter((skillId) => !this.cooldowns.has(skillId));
  }

  cooldownOf(skillId: string, nowMs: number): Timer | null {
    return timerAt(this.cooldowns.get(skillId), nowMs);
  }

  gcdAt(nowMs: number): Timer | null {
    return timerAt(this.gcd, nowMs);
  }

  /** Every cooldown still running at `nowMs` (keyed by skill id). */
  cooldownsAt(nowMs: number): Record<string, Timer> {
    const result: Record<string, Timer> = {};
    for (const [id, anchored] of this.cooldowns) {
      const timer = timerAt(anchored, nowMs);
      if (timer) result[id] = timer;
    }
    return result;
  }

  /** A cooldown or the GCD still runs (the bar keeps animating). */
  anyTimerRunning(nowMs: number): boolean {
    if (this.gcdAt(nowMs)) return true;
    for (const anchored of this.cooldowns.values()) if (anchored.endsAtMs > nowMs) return true;
    return false;
  }

  /**
   * `self` (spawn, takeover, SDK reconnection): the server re-sends a running cast right after
   * `self` (`resendCast`) but never a cast that ended while the socket was down, so the own cast
   * state is dropped here and comes back only when the server still casts.
   */
  resyncOwner(): void {
    this.approach = null;
    this.cast = null;
    this.interrupted = null;
  }

  /**
   * The own cast at `nowMs`, null when none; a cast more than `CAST_STALE_SLACK_MS` past its
   * planned end is dropped (its `cast_end` was lost).
   */
  castAt(nowMs: number): OwnCast | null {
    const cast = this.cast;
    if (cast && nowMs - cast.startedAtMs > cast.castMs + CAST_STALE_SLACK_MS) this.cast = null;
    return this.cast;
  }

  /** A cast for oneself or a friend runs or is on its way to the server: an attack would break it off. */
  helping(nowMs: number): boolean {
    const cast = this.castAt(nowMs);
    if (!cast) return nowMs - this.aidAskedMs < AID_ANSWER_MS;
    return skillOf(this.catalog, cast.skillId)?.target !== 'enemy';
  }

  startCast(message: CastMessage, nowMs: number): void {
    this.approach = null;
    this.aidAskedMs = Number.NEGATIVE_INFINITY;
    this.cast = {
      skillId: message.skillId,
      targetId: message.targetId,
      startedAtMs: nowMs,
      castMs: message.castMs,
    };
    this.interrupted = null;
  }

  endCast(message: CastEndMessage, nowMs: number): void {
    if (this.cast && this.cast.skillId !== message.skillId) return;
    this.cast = null;
    this.interrupted =
      message.result === 'interrupted' ? { skillId: message.skillId, atMs: nowMs } : null;
  }

  /** The own cast bar at `nowMs` (null = hidden). */
  castBarAt(nowMs: number): CastBarModel | null {
    const cast = this.castAt(nowMs);
    if (cast) {
      const elapsed = Math.max(nowMs - cast.startedAtMs, 0);
      return {
        skillId: cast.skillId,
        fraction: cast.castMs > 0 ? Math.min(elapsed / cast.castMs, 1) : 1,
        remainingMs: Math.max(cast.castMs - elapsed, 0),
        interrupted: false,
      };
    }
    const interrupted = this.interrupted;
    if (interrupted && nowMs - interrupted.atMs < CAST_INTERRUPTED_SHOW_MS) {
      return { skillId: interrupted.skillId, fraction: 1, remainingMs: 0, interrupted: true };
    }
    return null;
  }

  /** `effects` of one entity (a full list); the own entity also carries `moveFactor`. */
  setEffects(message: EffectsMessage, nowMs: number, selfId: number | null): void {
    const list = message.list.map((view: EffectView): ActiveEffect => ({
      skillId: view.skillId,
      kind: view.kind,
      endsAtMs: nowMs + view.remainingMs,
      totalMs: view.totalMs,
      root: view.root === true,
      ...(view.stagger === true ? { stagger: true } : {}),
    }));
    if (list.length > 0) this.effects.set(message.entity, list);
    else this.effects.delete(message.entity);
    if (message.entity === selfId) this.moveFactor = message.moveFactor ?? 1;
  }

  /** Active (not yet expired) effects of an entity at `nowMs`. */
  effectsOf(entity: number | null, nowMs: number): ActiveEffect[] {
    if (entity === null) return [];
    return (this.effects.get(entity) ?? []).filter((effect) => effect.endsAtMs > nowMs);
  }

  /** The entity is rooted by one of its known active effects. */
  rooted(entity: number | null, nowMs: number): boolean {
    return this.effectsOf(entity, nowMs).some((effect) => effect.root);
  }

  /** Keeps only the effect lists of the own entity and of the current target (target changed). */
  keepEffectsOf(selfId: number | null, targetId: number | null): void {
    for (const entity of [...this.effects.keys()]) {
      if (entity !== selfId && entity !== targetId) this.effects.delete(entity);
    }
  }
}

export interface CastBarModel {
  skillId: string;
  /** Progress 0..1 (1 for the interrupted flash). */
  fraction: number;
  remainingMs: number;
  interrupted: boolean;
}

/** `ui.buffs.remaining_s` / `remaining_min` of a remaining time (seconds rounded up). */
export function remainingLabel(ms: number): { key: string; params: { [k: string]: number } } {
  const seconds = Math.max(Math.ceil(ms / 1000), 0);
  if (seconds >= 120) {
    return { key: 'ui.buffs.remaining_min', params: { minutes: Math.ceil(seconds / 60) } };
  }
  return { key: 'ui.buffs.remaining_s', params: { seconds } };
}

/** One icon of an effect row (self or target frame). */
export interface EffectIconModel {
  skillId: string;
  kind: EffectKind;
  /** Helpful (buff, hot) or harmful (debuff, dot): border colour and shape. */
  harmful: boolean;
  root: boolean;
  /** R2.1. */
  stagger?: true;
  remaining: { key: string; params: { [k: string]: number } };
  /** Share of the duration still left (0..1), for the drain overlay. */
  fraction: number;
}

/**
 * The icon row of an entity's effects at `nowMs`: helpful first, then harmful; inside each group
 * by remaining time (longest first) and skill id (stable).
 */
export function effectRowModel(effects: readonly ActiveEffect[], nowMs: number): EffectIconModel[] {
  return effects
    .filter((effect) => effect.endsAtMs > nowMs)
    .sort((a, b) => {
      const harmA = a.kind === 'debuff' || a.kind === 'dot';
      const harmB = b.kind === 'debuff' || b.kind === 'dot';
      return (
        Number(harmA) - Number(harmB) ||
        b.endsAtMs - a.endsAtMs ||
        (a.skillId < b.skillId ? -1 : a.skillId > b.skillId ? 1 : 0)
      );
    })
    .map((effect) => {
      const remainingMs = effect.endsAtMs - nowMs;
      return {
        skillId: effect.skillId,
        kind: effect.kind,
        harmful: effect.kind === 'debuff' || effect.kind === 'dot',
        root: effect.root,
        ...(effect.stagger ? { stagger: true } : {}),
        remaining: remainingLabel(remainingMs),
        fraction: timerFraction({ remainingMs, totalMs: effect.totalMs }),
      };
    });
}
