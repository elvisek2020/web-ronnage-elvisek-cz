/**
 * M4.15 (docs/milestones/M4.15.md §5.1): progress of entering the world. Pure (tested): stages with
 * weights, each fed with its finished share (0–1). The shown value never goes down, so a late file
 * or a second attempt to connect cannot pull the bar back.
 */
export const LOADING_STAGES = ['assets', 'connect', 'scene', 'finish'] as const;
export type LoadingStage = (typeof LOADING_STAGES)[number];

/** Share of the bar per stage (%). */
export const LOADING_WEIGHTS: Readonly<Record<LoadingStage, number>> = {
  assets: 50,
  connect: 10,
  scene: 25,
  finish: 15,
};

export type LoadingShares = Readonly<Partial<Record<LoadingStage, number>>>;

export class LoadingProgress {
  private readonly shares: Record<LoadingStage, number> = {
    assets: 0,
    connect: 0,
    scene: 0,
    finish: 0,
  };

  /** Merges the finished shares of the stages; values outside 0–1 and drops are ignored. */
  update(next: LoadingShares): void {
    for (const stage of LOADING_STAGES) {
      const share = next[stage];
      if (share === undefined || !Number.isFinite(share)) continue;
      this.shares[stage] = Math.max(this.shares[stage], Math.min(Math.max(share, 0), 1));
    }
  }

  /** Whole percent, 0–100. */
  get percent(): number {
    let sum = 0;
    for (const stage of LOADING_STAGES) sum += LOADING_WEIGHTS[stage] * this.shares[stage];
    // Only a finished load says 100 %.
    return sum >= 100 - 1e-9 ? 100 : Math.floor(sum + 1e-9);
  }

  /** The stage the player waits for: the first unfinished one. */
  get stage(): LoadingStage {
    return LOADING_STAGES.find((stage) => this.shares[stage] < 1) ?? 'finish';
  }
}
