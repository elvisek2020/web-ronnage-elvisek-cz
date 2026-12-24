/**
 * M4.19: CPU and memory of this process between two readings (performance monitor and load tests).
 */
export interface ProcessReading {
  /** 100 = one core for the whole time; may be above it (garbage collection, zlib, argon2). */
  readonly cpuPct: number;
  readonly rssMb: number;
}

interface ProcessSource {
  cpuUsage(): { user: number; system: number };
  memoryUsage: { rss(): number };
}

const BYTES_PER_MB = 1024 * 1024;

export class ProcessMeter {
  private cpuUs: number;

  constructor(
    /** Monotonic time (ms). */
    private atMs: number,
    private readonly source: ProcessSource = process,
  ) {
    this.cpuUs = this.readCpu();
  }

  private readCpu(): number {
    const { user, system } = this.source.cpuUsage();
    return user + system;
  }

  /** Since the last call (or the construction). */
  read(nowMs: number): ProcessReading {
    const cpuUs = this.readCpu();
    const elapsedUs = Math.max(1, (nowMs - this.atMs) * 1000);
    const cpuPct = Math.round(((cpuUs - this.cpuUs) / elapsedUs) * 1000) / 10;
    this.cpuUs = cpuUs;
    this.atMs = nowMs;
    return { cpuPct, rssMb: Math.round(this.source.memoryUsage.rss() / BYTES_PER_MB) };
  }
}
