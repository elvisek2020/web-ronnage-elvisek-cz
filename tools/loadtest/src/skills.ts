/**
 * Skill-using bots (docs/milestones/M7.md §12.2, ADR 0031): with `--attack --skills <share>` that
 * share of bots uses its class's first known damage skill on its auto-attack target whenever its
 * own `cooldowns` say ready, once the auto-attack swung at that target (so it is in reach: every
 * class's damage skill reaches at least as far as its auto-attack). Pure state machine like
 * CombatController; the bot sends what `tick` returns.
 */
import type { CastEndMessage, CooldownsMessage } from '@ronnage/protocol';
import { isRunningBot } from './run';

/** What the controller needs to know about a skill (from the content bundle). */
export interface SkillInfo {
  target: 'self' | 'enemy' | 'ally';
  effects: readonly { kind: string }[];
}

export const SKILL_TIMING = {
  /** An unanswered `skill_use` (no `cooldowns`, no `skill_rejected`) is given up after this. */
  answerTimeoutMs: 2_000,
  /** Pause after a refusal before the next try. */
  retryAfterRejectMs: 1_000,
} as const;

export interface SkillCounters {
  /** `skill_use` messages sent. */
  uses: number;
  /** Own `combat_events` entries of the chosen skill (`misses` of those missed). */
  hits: number;
  misses: number;
  /** `skill_rejected` by reason (expected now and then, e.g. `target_dead`, `out_of_range`). */
  rejected: Record<string, number>;
  /** Own `cast_end` results. */
  castsCompleted: number;
  castsInterrupted: number;
}

export function emptySkillCounters(): SkillCounters {
  return { uses: 0, hits: 0, misses: 0, rejected: {}, castsCompleted: 0, castsInterrupted: 0 };
}

export function addSkillCounters(into: SkillCounters, add: SkillCounters): void {
  into.uses += add.uses;
  into.hits += add.hits;
  into.misses += add.misses;
  into.castsCompleted += add.castsCompleted;
  into.castsInterrupted += add.castsInterrupted;
  for (const [reason, n] of Object.entries(add.rejected)) {
    into.rejected[reason] = (into.rejected[reason] ?? 0) + n;
  }
}

/**
 * Even spread over whole class rounds (`botClassId` alternates classes by index): share 0.5 with
 * two classes = every second pair of bots, so every class (and its instant or cast skill) gets the
 * same share. Spreading by index alone would pick only odd indices = one class.
 */
export function isSkillBot(index: number, share: number, classCount = 1): boolean {
  const rounds = Math.max(1, Math.floor(classCount));
  return isRunningBot(Math.floor(index / rounds), share);
}

/** The first known skill with a damage effect on an enemy target (class order), or null. */
export function damageSkillOf(
  known: readonly string[],
  catalog: Readonly<Record<string, SkillInfo>>,
): string | null {
  for (const id of known) {
    const skill = Object.hasOwn(catalog, id) ? catalog[id] : undefined;
    if (skill?.target === 'enemy' && skill.effects.some((e) => e.kind === 'damage')) return id;
  }
  return null;
}

export class SkillController {
  readonly counters = emptySkillCounters();
  private skillId: string | null = null;
  /** Earliest time of the next use (GCD and the skill's cooldown from the last `cooldowns`). */
  private readyAtMs = 0;
  /** A `skill_use` waits for its answer until this time (0 = none pending). */
  private pendingUntilMs = 0;
  /** The own cast runs until this time (0 = none). */
  private castingUntilMs = 0;
  /** The auto-attack target the bot already swung at (= in reach), null = none yet. */
  private inReachOf: number | null = null;

  constructor(private readonly catalog: Readonly<Record<string, SkillInfo>>) {}

  /** The skill the bot uses (null until `skills` named a damage skill). */
  get skill(): string | null {
    return this.skillId;
  }

  onSkills(known: readonly string[]): void {
    this.skillId = damageSkillOf(known, this.catalog);
  }

  /** A full cooldown snapshot: ready again after the GCD and the chosen skill's cooldown. */
  onCooldowns(nowMs: number, message: CooldownsMessage): void {
    const own = message.entries.find((e) => e.skillId === this.skillId)?.remainingMs ?? 0;
    this.readyAtMs = nowMs + Math.max(message.gcdMs, own);
    this.pendingUntilMs = 0;
  }

  onRejected(nowMs: number, reason: string): void {
    this.counters.rejected[reason] = (this.counters.rejected[reason] ?? 0) + 1;
    this.pendingUntilMs = 0;
    this.readyAtMs = Math.max(this.readyAtMs, nowMs + SKILL_TIMING.retryAfterRejectMs);
  }

  onCast(nowMs: number, castMs: number): void {
    this.castingUntilMs = nowMs + castMs;
  }

  onCastEnd(message: CastEndMessage): void {
    this.castingUntilMs = 0;
    this.pendingUntilMs = 0;
    if (message.result === 'completed') this.counters.castsCompleted++;
    else this.counters.castsInterrupted++;
  }

  /**
   * True while the own cast runs or a `skill_use` awaits its answer: the bot must not walk, steer
   * or walk to loot then (moving interrupts a cast with `moved`, M7.md §6.1.4).
   */
  holding(nowMs: number): boolean {
    return nowMs < this.castingUntilMs || nowMs < this.pendingUntilMs;
  }

  /** An own auto-attack swing at `target` (a `combat_events` entry without `skill`). */
  onSwing(target: number): void {
    this.inReachOf = target;
  }

  /** An own `combat_events` entry of the chosen skill. */
  onHit(miss: boolean): void {
    this.counters.hits++;
    if (miss) this.counters.misses++;
  }

  /** Called by the bot's timer with its current auto-attack target (null = not fighting). */
  tick(nowMs: number, target: number | null): { skillId: string; targetId: number } | null {
    if (this.skillId === null || target === null || this.inReachOf !== target) return null;
    if (nowMs < this.castingUntilMs || nowMs < this.pendingUntilMs || nowMs < this.readyAtMs) {
      return null;
    }
    this.pendingUntilMs = nowMs + SKILL_TIMING.answerTimeoutMs;
    this.counters.uses++;
    return { skillId: this.skillId, targetId: target };
  }
}
