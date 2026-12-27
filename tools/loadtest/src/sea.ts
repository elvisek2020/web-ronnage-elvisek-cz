/**
 * P1 (ADR 0095, docs/modules/tide.md): the sea as a bot knows it. Where the water works says the content, when says the clock of the server
 * (`walkers`, `walker_state`), exactly as for a player. Pure.
 */
import type { ContentBundle, TideRules, ZoneTide } from '@ronnage/content-schema';
import {
  floodedKindAt,
  openTideGround,
  tideAt,
  wadeStepOf,
  type TideGround,
} from '@ronnage/shared';

export interface ZoneSea {
  readonly ground: TideGround;
  readonly clock: ZoneTide;
  readonly rules: TideRules;
}

/** Null for a zone without a tide. */
export function zoneSeaOf(content: ContentBundle, zoneId: string): ZoneSea | null {
  const zone = Object.hasOwn(content.zones, zoneId) ? content.zones[zoneId] : undefined;
  const map = zone?.map === undefined ? undefined : content.maps[zone.map];
  const rules = content.balance.tide;
  const clock = zone?.tide;
  const ground = map && clock && rules ? openTideGround(map, clock, rules) : null;
  return ground && clock && rules ? { ground, clock, rules } : null;
}

/** A current runs there now: nobody stops in it. */
export function gullyRunsAt({ clock, ground }: ZoneSea, worldMs: number, x: number, z: number) {
  const now = tideAt(clock, worldMs);
  return now.flow !== 0 && floodedKindAt(ground, now, x, z) === 'gully';
}

/** `wadeStep` of `wadingSpeedMps` for somebody of `level` there now. */
export function wadeStepIn(
  { clock, ground, rules }: ZoneSea,
  worldMs: number,
  at: { x: number; z: number },
  level: number,
  walkMps: number,
): number | null {
  if (floodedKindAt(ground, tideAt(clock, worldMs), at.x, at.z) === 'none') return null;
  return wadeStepOf(level, rules.step_mps, walkMps);
}

/** The time of the world, out of the messages that say it. A bot needs no more than the last one: the sea takes minutes. */
export class SeaClock {
  private offsetMs: number | null = null;

  /** `walkers` or `walker_state` came at `nowMs`. */
  hear(worldMs: number, nowMs: number): void {
    this.offsetMs = worldMs - nowMs;
  }

  /** Null until the server has said it. */
  worldMs(nowMs: number): number | null {
    return this.offsetMs === null ? null : nowMs + this.offsetMs;
  }
}
