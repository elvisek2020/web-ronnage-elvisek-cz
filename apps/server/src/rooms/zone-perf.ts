/**
 * M4.16 (docs/milestones/M4.16.md §7): how the server keeps up, for the performance monitor of staff.
 * Collects the step times the metrics take anyway and sends `server_perf` every
 * `SERVER_PERF_INTERVAL_MS` to connections with the role gm or admin (the role the room polls), never
 * to a player.
 */
import { SERVER_PERF_INTERVAL_MS, type ServerPerfMessage } from '@ronnage/protocol';
import { isStaff } from '../moderation/types';
import type { SocialMember } from './zone-social';

export interface ZonePerfHost {
  /** Spawned, connected characters. */
  members(): Iterable<SocialMember>;
  /** Players of the whole zone. */
  players(): number;
}

const round = (ms: number): number => Math.round(ms * 100) / 100;

export class ZonePerf {
  private sumMs = 0;
  private maxMs = 0;
  private steps = 0;
  private sentAtMs: number;

  constructor(
    /** Time a step may take (ms). */
    private readonly budgetMs: number,
    private readonly host: ZonePerfHost,
    nowMs: number,
  ) {
    this.sentAtMs = nowMs;
  }

  /** After every step: its length, the mobs in the zone and the time (monotonic, ms). */
  stepped(stepMs: number, mobs: number, nowMs: number): void {
    this.sumMs += stepMs;
    this.maxMs = Math.max(this.maxMs, stepMs);
    this.steps += 1;
    if (nowMs - this.sentAtMs < SERVER_PERF_INTERVAL_MS) return;
    const message: ServerPerfMessage = {
      tickMs: round(this.sumMs / this.steps),
      tickMaxMs: round(this.maxMs),
      budgetMs: this.budgetMs,
      players: this.host.players(),
      mobs,
    };
    this.sentAtMs = nowMs;
    this.sumMs = this.maxMs = this.steps = 0;
    for (const member of this.host.members()) {
      if (isStaff(member.social.role)) member.client.send('server_perf', message);
    }
  }
}
