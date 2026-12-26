/**
 * Skill-using bots (docs/milestones/M7.md §12.2, ADR 0031): with `--attack --skills <share>` that
 * share of bots uses its class's first known damage skill on its auto-attack target whenever its
 * own `cooldowns` say ready. M4.16: also from afar, the server walks the character into range
 * (`skill_approach`); the bot leaves it alone meanwhile. Pure state machine like CombatController; the
 * bot sends what `tick` returns.
 */
import type { CastEndMessage, CooldownsMessage, SkillApproachMessage } from '@ronnage/protocol';
import { isRunningBot } from './run';

/** What the controller needs to know about a skill (from the content bundle). */
export interface SkillInfo {
  target: 'self' | 'enemy' | 'ally';
  effects: readonly { kind: string }[];
  /** R2.2: only on a weakened target. */
  only_if?: object;
}

export const SKILL_TIMING = {
  /** An unanswered `skill_use` (no `cooldowns`, no `skill_rejected`) is given up after this. */
  answerTimeoutMs: 2_000,
  /** Pause after a refusal before the next try. */
  retryAfterRejectMs: 1_000,
  /** A walk into range without its end is given up after this (`skills.approach_max_s` is 15 s). */
  approachTimeoutMs: 20_000,
} as const;

export interface SkillCounters {
  /** `skill_use` messages sent. */
  uses: number;
  /** M4.16: walks into range (`skill_approach`). */
  approaches: number;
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
  return {
    uses: 0,
    approaches: 0,
    hits: 0,
    misses: 0,
    rejected: {},
    castsCompleted: 0,
    castsInterrupted: 0,
  };
}

export function addSkillCounters(into: SkillCounters, add: SkillCounters): void {
  into.uses += add.uses;
  into.approaches += add.approaches;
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

/**
 * The first known skill with a damage effect on an enemy target (class order), or null. R2.2: never one that has to wait for its
 * moment (a run needs a distance, a finisher a weak target); bots leave those to players.
 */
export function damageSkillOf(
  known: readonly string[],
  catalog: Readonly<Record<string, SkillInfo>>,
): string | null {
  for (const id of known) {
    const skill = Object.hasOwn(catalog, id) ? catalog[id] : undefined;
    if (skill?.target !== 'enemy' || skill.only_if) continue;
    if (skill.effects.some((e) => e.kind === 'dash')) continue;
    if (skill.effects.some((e) => e.kind === 'damage')) return id;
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
  /** The server walks the character into range until this time (0 = it does not). */
  private approachingUntilMs = 0;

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

  /** M4.16 `skill_approach`: the walk started, or it is over in any way. */
  onApproach(nowMs: number, message: SkillApproachMessage): void {
    this.pendingUntilMs = 0;
    this.approachingUntilMs = message.approach ? nowMs + SKILL_TIMING.approachTimeoutMs : 0;
    if (message.approach) this.counters.approaches++;
  }

  /** While true the bot sends nothing of its own: every other intent would end the walk. */
  approaching(nowMs: number): boolean {
    return nowMs < this.approachingUntilMs;
  }

  /**
   * True while the own cast runs, the character walks into range or a `skill_use` awaits its answer: the bot must not walk, steer
   * or walk to loot then (moving interrupts a cast with `moved`, M7.md §6.1.4).
   */
  holding(nowMs: number): boolean {
    return nowMs < this.castingUntilMs || nowMs < this.pendingUntilMs || this.approaching(nowMs);
  }

  /** An own `combat_events` entry of the chosen skill. */
  onHit(miss: boolean): void {
    this.counters.hits++;
    if (miss) this.counters.misses++;
  }

  /** Called by the bot's timer with its current auto-attack target (null = not fighting). */
  tick(nowMs: number, target: number | null): { skillId: string; targetId: number } | null {
    if (this.skillId === null || target === null) return null;
    if (this.holding(nowMs) || nowMs < this.readyAtMs) return null;
    this.pendingUntilMs = nowMs + SKILL_TIMING.answerTimeoutMs;
    this.counters.uses++;
    return { skillId: this.skillId, targetId: target };
  }
}
