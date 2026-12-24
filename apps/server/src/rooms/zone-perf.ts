/**
 * M4.16 (docs/milestones/M4.16.md §7): how the server keeps up, for the performance monitor of staff.
 * Collects the step times the metrics take anyway and sends `server_perf` every
 * `SERVER_PERF_INTERVAL_MS` to connections with the role gm or admin (the role the room polls), never
 * to a player. M4.19: with CPU and memory of the process and the number of bots.
 */
import { SERVER_PERF_INTERVAL_MS, type ServerPerfMessage } from '@ronnage/protocol';
import { ProcessMeter } from '../bots/process-meter';
import { isStaff } from '../moderation/types';
import type { SocialMember } from './zone-social';

export interface ZonePerfHost {
  /** Spawned, connected characters. */
  members(): Iterable<SocialMember>;
  /** Players of the whole zone (M4.19: without bots). */
  players(): number;
  /** M4.19: bots of the server in the zone. */
  bots(): number;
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
    /** M4.19: CPU and memory of the process. */
    private readonly meter: ProcessMeter = new ProcessMeter(nowMs),
  ) {
    this.sentAtMs = nowMs;
  }

  /** After every step: its length, the mobs in the zone and the time (monotonic, ms). */
  stepped(stepMs: number, mobs: number, nowMs: number): void {
    this.sumMs += stepMs;
    this.maxMs = Math.max(this.maxMs, stepMs);
    this.steps += 1;
    if (nowMs - this.sentAtMs < SERVER_PERF_INTERVAL_MS) return;
    const { cpuPct, rssMb } = this.meter.read(nowMs);
    const message: ServerPerfMessage = {
      tickMs: round(this.sumMs / this.steps),
      tickMaxMs: round(this.maxMs),
      budgetMs: this.budgetMs,
      players: this.host.players(),
      mobs,
      cpuPct,
      rssMb,
      bots: this.host.bots(),
    };
    this.sentAtMs = nowMs;
    this.sumMs = this.maxMs = this.steps = 0;
    for (const member of this.host.members()) {
      if (isStaff(member.social.role)) member.client.send('server_perf', message);
    }
  }
}
