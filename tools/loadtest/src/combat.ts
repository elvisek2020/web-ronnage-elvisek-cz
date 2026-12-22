/**
 * Combat decisions of one bot (docs/milestones/M3.md §8) as a pure state machine like
 * WalkController: after `died` the bot sends `respawn` 1-3 s later (retrying while still dead);
 * with `--attack` an alive, idle bot now and then attacks the nearest living mob it sees in
 * `state.mobs`. Walking pauses while the bot is dead or auto-attacking (a `move_to` would cancel
 * the attack, and `move_to` while dead only earns `immobile` rejections).
 */
import type { Point, Random } from './nav';

export const COMBAT_TIMING = {
  /** Delay between `died` and `respawn`: uniform in [min, max] ms (M3.md §8: 1-3 s). */
  respawnMinMs: 1_000,
  respawnMaxMs: 3_000,
  /** Still dead this long after a `respawn` (lost or rejected): send it again. */
  respawnRetryMs: 5_000,
  /** Pause between two attack decisions of an idle bot: uniform in [min, max] ms. */
  attackMinMs: 8_000,
  attackMaxMs: 20_000,
  /** Only mobs this close are attacked (well inside `max_target_distance_m`). */
  attackRangeM: 30,
  /** An auto-attack without an `auto_attack` stop for this long is considered over. */
  attackTimeoutMs: 60_000,
} as const;

export interface CombatCounters {
  /** `attack` messages sent. */
  attacks: number;
  /** `auto_attack` starts / stops of the own character. */
  started: number;
  stopped: number;
  /** Kills by this bot (`combat_events` with src = self and `killed`). */
  kills: number;
  /** `died` messages. */
  deaths: number;
  /** `respawn` messages sent. */
  respawns: number;
  /** `combat_rejected` by reason (expected now and then, not a failure). */
  rejected: Record<string, number>;
}

export interface VisibleMob extends Point {
  id: number;
  dead: boolean;
}

export type CombatAction = { type: 'respawn' } | { type: 'attack'; entityId: number } | null;

export interface CombatOptions {
  /** `--attack`: attack mobs now and then. */
  attack: boolean;
}

/** Nearest living mob within `maxDistanceM` of `from` (ties: lower id), or undefined. */
export function nearestMob(
  from: Point,
  mobs: readonly VisibleMob[],
  maxDistanceM: number,
): VisibleMob | undefined {
  let best: VisibleMob | undefined;
  let bestD = Infinity;
  for (const mob of mobs) {
    if (mob.dead) continue;
    const d = Math.sqrt((mob.x - from.x) ** 2 + (mob.z - from.z) ** 2);
    if (d > maxDistanceM) continue;
    if (d < bestD || (d === bestD && best !== undefined && mob.id < best.id)) {
      best = mob;
      bestD = d;
    }
  }
  return best;
}

export class CombatController {
  readonly counters: CombatCounters = {
    attacks: 0,
    started: 0,
    stopped: 0,
    kills: 0,
    deaths: 0,
    respawns: 0,
    rejected: {},
  };
  /** Earliest time of the next `respawn` while dead (null = alive as far as we know). */
  private respawnAtMs: number | null = null;
  /** Current auto-attack target and when it started (null = none). */
  private attacking: { target: number; sinceMs: number } | null = null;
  private nextAttackMs: number;

  constructor(
    private readonly random: Random,
    private readonly options: CombatOptions,
    startMs: number,
  ) {
    this.nextAttackMs = startMs + this.delay(COMBAT_TIMING.attackMinMs, COMBAT_TIMING.attackMaxMs);
  }

  private delay(min: number, max: number): number {
    return min + Math.floor(this.random() * (max - min + 1));
  }

  /** True while walking must pause (dead, waiting for respawn, or auto-attacking). */
  get busy(): boolean {
    return this.respawnAtMs !== null || this.attacking !== null;
  }

  get dead(): boolean {
    return this.respawnAtMs !== null;
  }

  /** M7: the current (or requested) auto-attack target, null when not fighting. */
  get target(): number | null {
    return this.attacking?.target ?? null;
  }

  onDied(nowMs: number): void {
    this.counters.deaths++;
    this.attacking = null;
    this.respawnAtMs = nowMs + this.delay(COMBAT_TIMING.respawnMinMs, COMBAT_TIMING.respawnMaxMs);
  }

  onAutoAttack(nowMs: number, target: number | null): void {
    if (target === null) {
      if (this.attacking) this.counters.stopped++;
      this.attacking = null;
      this.nextAttackMs = nowMs + this.delay(COMBAT_TIMING.attackMinMs, COMBAT_TIMING.attackMaxMs);
    } else {
      this.counters.started++;
      this.attacking = { target, sinceMs: nowMs };
    }
  }

  onKill(): void {
    this.counters.kills++;
  }

  onRejected(nowMs: number, action: string, reason: string): void {
    this.counters.rejected[reason] = (this.counters.rejected[reason] ?? 0) + 1;
    // A refused respawn (`not_dead`) means we are alive again.
    if (action === 'respawn' && reason === 'not_dead') this.respawnAtMs = null;
    if (action === 'attack') {
      this.attacking = null;
      this.nextAttackMs = nowMs + this.delay(COMBAT_TIMING.attackMinMs, COMBAT_TIMING.attackMaxMs);
    }
  }

  /**
   * Called by the bot's timer. `ownDead` = own `dead` flag from the state (undefined until the
   * own player is visible); `mobs` = the bot's `state.mobs`.
   */
  tick(
    nowMs: number,
    own: (Point & { dead: boolean }) | undefined,
    mobs: readonly VisibleMob[],
  ): CombatAction {
    if (own === undefined) return null;
    if (this.respawnAtMs !== null) {
      if (!own.dead && nowMs >= this.respawnAtMs) {
        // The state says alive again (our respawn worked, or it happened elsewhere).
        this.respawnAtMs = null;
      } else if (nowMs >= this.respawnAtMs) {
        this.respawnAtMs = nowMs + COMBAT_TIMING.respawnRetryMs;
        this.counters.respawns++;
        return { type: 'respawn' };
      } else {
        return null;
      }
    }
    if (own.dead) {
      // Dead without a `died` message (e.g. joined while dead): respawn after the usual delay.
      this.onDied(nowMs);
      this.counters.deaths--;
      return null;
    }
    if (this.attacking !== null) {
      if (nowMs - this.attacking.sinceMs >= COMBAT_TIMING.attackTimeoutMs)
        this.onAutoAttack(nowMs, null);
      return null;
    }
    if (!this.options.attack || nowMs < this.nextAttackMs) return null;
    this.nextAttackMs = nowMs + this.delay(COMBAT_TIMING.attackMinMs, COMBAT_TIMING.attackMaxMs);
    const mob = nearestMob(own, mobs, COMBAT_TIMING.attackRangeM);
    if (!mob) return null;
    this.counters.attacks++;
    // Waiting for `auto_attack`; treat as attacking at once so the walker pauses.
    this.attacking = { target: mob.id, sinceMs: nowMs };
    return { type: 'attack', entityId: mob.id };
  }
}
