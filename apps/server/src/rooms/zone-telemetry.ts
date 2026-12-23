/**
 * P1.2 server telemetry of a zone room (ADR 0026, docs/milestones/P1.2.md §5.3–§5.4): turns sim
 * EventBus events (relayed by ZoneRoom's existing handlers) into low-cardinality Prometheus metrics
 * and samples live player positions into the aggregated heat map (`telemetry_heat`). No account or
 * character id is ever stored or used as a label: entities are only kept in memory while the
 * player is in the zone. Driven by `tick(Date.now())` from every room step.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import type { EntityId, SimEvents } from '@ronnage/sim';
import { areaAt } from '@ronnage/shared';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';
import {
  funnelStepsOfLevelUp,
  heatCellOf,
  hourBucketOf,
  levelBandOf,
  levelBands,
} from '../telemetry/levels';
import {
  DEATH_CAUSES,
  type HeatCellSample,
  NEWCOMER_FUNNEL_STEPS,
  NO_AREA_LABEL,
  type TelemetryHeatRepository,
  type TelemetrySettings,
} from '../telemetry/types';

export interface ZoneTelemetryDeps {
  readonly zoneId: string;
  /** Zone areas (`content.zones[zoneId].areas`) and `balance.xp_curve.max_level`. */
  readonly content: ContentBundle;
  readonly metrics: ServerMetrics;
  readonly log: Logger;
  readonly settings: TelemetrySettings;
  /** Null = no heat map persistence (room fixtures); metrics still work. */
  readonly heat: TelemetryHeatRepository | null;
}

/** A live player position for sampling. */
export interface TelemetryPlayer {
  readonly x: number;
  readonly z: number;
  /** M4.15: the staff test mode is on: counted in the area gauge, never in the heat map. */
  readonly superMode?: boolean;
}

/** What the zone room provides (implemented in ZoneRoom.ts). */
export interface ZoneTelemetryHost {
  /** Spawned players controlled by a connection (not lingering, not dead), with sim positions. */
  livePlayers(): Iterable<TelemetryPlayer>;
  /** Whether the entity is a mob (sim `Mob` component). */
  isMob(entity: EntityId): boolean;
  /**
   * M4.9 (M4.9.md §9): whether the character counts for the zone steps of the newcomer funnel
   * (the account's first character, `ZoneAuth.funnelNewcomer`). Alternative characters never count.
   */
  isFunnelNewcomer(characterId: string): boolean;
  /** M4.15: a switch of the staff test mode is on (level-ups then count in no band). */
  isSuperMode?(entity: EntityId): boolean;
}

/**
 * Bound of the in-memory heat aggregate after a failed flush: beyond this many keys (the database
 * has been down for a long time) the aggregate is dropped instead of growing without limit.
 */
export const MAX_PENDING_HEAT_KEYS = 100_000;

type ZoneAreas = ContentBundle['zones'][string]['areas'];

interface PendingCell {
  readonly bucketMs: number;
  readonly cellX: number;
  readonly cellZ: number;
  samples: number;
}

const heatKey = (bucketMs: number, cellX: number, cellZ: number) => `${bucketMs}:${cellX}:${cellZ}`;

export class ZoneTelemetry {
  /** Session start (wall clock) per player entity in the zone. */
  private readonly sessions = new Map<EntityId, number>();
  /** Funnel newcomers that entered as fresh characters (level 1, 0 XP) and have not killed yet. */
  private readonly fresh = new Set<EntityId>();
  /** M4.9: entities of characters that count for the funnel (`host.isFunnelNewcomer`). */
  private readonly newcomers = new Set<EntityId>();
  private pending = new Map<string, PendingCell>();
  private readonly areas: ZoneAreas;
  private readonly areaLabels: readonly string[];
  private readonly maxLevel: number;
  private nextSampleAtMs: number | null = null;
  private nextFlushAtMs: number | null = null;
  private flushing: Promise<void> | null = null;
  private disposed = false;

  constructor(
    private readonly deps: ZoneTelemetryDeps,
    private readonly host: ZoneTelemetryHost,
  ) {
    const { content, zoneId, metrics } = deps;
    const zone = Object.hasOwn(content.zones, zoneId) ? content.zones[zoneId] : undefined;
    this.areas = zone?.areas ?? [];
    this.areaLabels = [...new Set([...this.areas.map((a) => a.id), NO_AREA_LABEL])];
    this.maxLevel = content.balance.xp_curve.max_level;
    // Zero series, so dashboards show 0 instead of "no data" before the first event.
    for (const band of levelBands(this.maxLevel)) metrics.levelUpsByBand.inc({ band }, 0);
    for (const cause of DEATH_CAUSES) metrics.playerDeaths.inc({ cause }, 0);
    for (const step of NEWCOMER_FUNNEL_STEPS) metrics.newcomerFunnel.inc({ step }, 0);
    for (const area of this.areaLabels) metrics.playersByArea.set({ zone: zoneId, area }, 0);
  }

  /**
   * `presence.player_entered`: session start (wall clock `nowMs`); a funnel newcomer (M4.9: the
   * account's first character) is a level-up candidate and, when fresh, a first-kill candidate.
   */
  playerEntered(event: SimEvents['presence.player_entered'], nowMs: number): void {
    this.sessions.set(event.entity, nowMs);
    if (!this.host.isFunnelNewcomer(event.characterId)) return;
    this.newcomers.add(event.entity);
    const { progress } = event;
    if (!progress || (progress.level === 1 && progress.xp === 0)) this.fresh.add(event.entity);
  }

  /** `presence.player_left`: observes `sessionDuration`, forgets the entity. */
  playerLeft(event: SimEvents['presence.player_left'], nowMs: number): void {
    const started = this.sessions.get(event.entity);
    if (started !== undefined) {
      this.deps.metrics.sessionDuration.observe(Math.max(0, nowMs - started) / 1000);
    }
    this.sessions.delete(event.entity);
    this.fresh.delete(event.entity);
    this.newcomers.delete(event.entity);
  }

  /**
   * M4.15 (docs/milestones/M4.15.md §6.1): the character used the staff test mode: it leaves the
   * newcomer funnel for the rest of this session, also after the mode is off again.
   */
  superUsed(entity: EntityId): void {
    this.fresh.delete(entity);
    this.newcomers.delete(entity);
  }

  /** `vitals.died`: counts `playerDeaths{cause}` when the dead entity is a tracked player. */
  died(event: SimEvents['vitals.died']): void {
    if (!this.sessions.has(event.entity)) return;
    const { killer } = event;
    const cause = killer !== null && this.host.isMob(killer) ? 'mob' : 'other';
    this.deps.metrics.playerDeaths.inc({ cause });
  }

  /** `progression.xp_gained`: funnel `first_kill` for a fresh character's first kill XP. */
  xpGained(event: SimEvents['progression.xp_gained']): void {
    if (event.source !== null && this.fresh.delete(event.entity)) {
      this.deps.metrics.newcomerFunnel.inc({ step: 'first_kill' });
    }
  }

  /**
   * `progression.leveled_up`: `levelUpsByBand`; funnel `level_2` / `level_5` of newcomers only.
   * M4.15: nothing while the staff test mode is on.
   */
  leveledUp(event: SimEvents['progression.leveled_up']): void {
    if (this.host.isSuperMode?.(event.entity)) return;
    const { metrics } = this.deps;
    metrics.levelUpsByBand.inc({ band: levelBandOf(event.level, this.maxLevel) });
    if (!this.newcomers.has(event.entity)) return;
    for (const step of funnelStepsOfLevelUp(event.previousLevel, event.level)) {
      metrics.newcomerFunnel.inc({ step });
    }
  }

  /** Every room step: sampling every `sampleIntervalMs`, heat flush every `heatFlushIntervalMs`. */
  tick(nowMs: number): void {
    if (this.disposed) return;
    const { sampleIntervalMs, heatFlushIntervalMs } = this.deps.settings;
    // The first tick starts both periods: the first sample comes one interval later.
    this.nextSampleAtMs ??= nowMs + sampleIntervalMs;
    this.nextFlushAtMs ??= nowMs + heatFlushIntervalMs;
    if (nowMs >= this.nextSampleAtMs) {
      this.nextSampleAtMs = nowMs + sampleIntervalMs;
      this.sample(nowMs);
    }
    if (nowMs >= this.nextFlushAtMs) {
      this.nextFlushAtMs = nowMs + heatFlushIntervalMs;
      void this.flush();
    }
  }

  /** Writes the pending heat map aggregate (never rejects; failure keeps it for the next flush). */
  flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    const { heat } = this.deps;
    if (!heat || this.pending.size === 0) return Promise.resolve();
    const batch = this.pending;
    this.pending = new Map();
    const rows: HeatCellSample[] = [...batch.values()].map((cell) => ({
      zoneId: this.deps.zoneId,
      bucketStart: new Date(cell.bucketMs),
      cellX: cell.cellX,
      cellZ: cell.cellZ,
      samples: cell.samples,
    }));
    const run = async (): Promise<void> => {
      try {
        await heat.addSamples(rows);
        this.deps.metrics.telemetryHeatFlushes.inc({ result: 'ok' });
      } catch (err) {
        this.deps.metrics.telemetryHeatFlushes.inc({ result: 'error' });
        this.mergeBack(batch);
        this.deps.log.warn(
          { err: loggableError(err), rows: rows.length, pending: this.pending.size },
          'heat map flush failed; kept for the next flush',
        );
      }
    };
    const current = run().finally(() => {
      if (this.flushing === current) this.flushing = null;
    });
    this.flushing = current;
    return current;
  }

  /** Final flush and removal of this zone's `playersByArea` series (room disposal). */
  async dispose(): Promise<void> {
    this.disposed = true;
    // A flush in flight first, then one more for whatever was sampled meanwhile.
    while (this.flushing) await this.flushing;
    await this.flush();
    for (const area of this.areaLabels) {
      this.deps.metrics.playersByArea.remove({ zone: this.deps.zoneId, area });
    }
    this.sessions.clear();
    this.fresh.clear();
    this.newcomers.clear();
  }

  /** Players per area (gauge) and one heat sample per live player. */
  private sample(nowMs: number): void {
    const { metrics, zoneId } = this.deps;
    const perArea = new Map<string, number>(this.areaLabels.map((label) => [label, 0]));
    const bucketMs = hourBucketOf(nowMs).getTime();
    let samples = 0;
    for (const { x, z, superMode } of this.host.livePlayers()) {
      const area = areaAt(this.areas, x, z)?.id ?? NO_AREA_LABEL;
      perArea.set(area, (perArea.get(area) ?? 0) + 1);
      if (superMode === true) continue;
      const { cellX, cellZ } = heatCellOf(x, z);
      const key = heatKey(bucketMs, cellX, cellZ);
      const cell = this.pending.get(key);
      if (cell) cell.samples += 1;
      else this.pending.set(key, { bucketMs, cellX, cellZ, samples: 1 });
      samples++;
    }
    for (const [area, count] of perArea) metrics.playersByArea.set({ zone: zoneId, area }, count);
    if (samples > 0) metrics.telemetryHeatSamples.inc(samples);
  }

  /** Adds a failed batch back into the pending aggregate (bounded by MAX_PENDING_HEAT_KEYS). */
  private mergeBack(batch: Map<string, PendingCell>): void {
    for (const [key, cell] of batch) {
      const existing = this.pending.get(key);
      if (existing) existing.samples += cell.samples;
      else this.pending.set(key, cell);
    }
    if (this.pending.size > MAX_PENDING_HEAT_KEYS) {
      this.deps.log.error(
        { pending: this.pending.size, limit: MAX_PENDING_HEAT_KEYS },
        'heat map aggregate dropped: the database has been unavailable for too long',
      );
      this.pending = new Map();
    }
  }
}
