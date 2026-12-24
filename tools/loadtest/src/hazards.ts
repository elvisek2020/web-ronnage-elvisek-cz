/**
 * M4.19 after the merge with M4.18 (docs/modules/bots.md „Žhavá země“): ground that hurts, for bots that mind it.
 * The server leads a clicked path round it, but whoever stops there burns on. `pnpm loadtest` does not use this:
 * its bots stay as simple as they were. Pure.
 */
import { decodeGroundRuns, type ContentBundle, type GroundType } from '@ronnage/content-schema';
import { cellIndex, isReachable, type BotGrid, type Point } from './nav';

export interface HurtingGround {
  /** The zone without its hurting cells and their neighbours: `isReachable` = fit for a destination or a rest. */
  readonly grid: BotGrid;
  /** One byte per cell of `grid`: 1 = `balance.hazards` burns there. */
  readonly hurts: Uint8Array;
}

/** Null when nothing in the zone hurts. */
export function hurtingGroundOf(content: ContentBundle, grid: BotGrid): HurtingGround | null {
  const rules = content.balance.hazards;
  const mapId = content.zones[grid.zoneId]?.map;
  const map = mapId === undefined ? undefined : content.maps[mapId];
  if (!rules || !map) return null;
  const { ground } = map;
  const types = decodeGroundRuns(ground.runs, ground.cols * ground.rows);
  const burns = ground.palette.map((type: GroundType) => rules.grounds[type] !== undefined);
  const { cols, rows, cellSize } = grid;
  const scale = ground.cell_size_m / cellSize;
  const hurts = new Uint8Array(cols * rows);
  const reachable = grid.reachable.slice();
  let some = false;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const cell = Math.floor(row / scale) * ground.cols + Math.floor(col / scale);
      if (!burns[types[cell] as number]) continue;
      some = true;
      hurts[row * cols + col] = 1;
      for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r++) {
        reachable.fill(0, r * cols + Math.max(0, col - 1), r * cols + Math.min(cols, col + 2));
      }
    }
  }
  return some ? { grid: { ...grid, reachable }, hurts } : null;
}

export function hurtsAt({ grid, hurts }: HurtingGround, x: number, z: number): boolean {
  const index = cellIndex(grid, x, z);
  return index >= 0 && hurts[index] === 1;
}

/** Cracks are a few metres wide; whoever finds nothing this near stays where it is. */
const LOOK_AROUND_M = 25;

/** The nearest spot (middle of a cell) that does not hurt, null when there is none around. */
export function wayOff({ grid }: HurtingGround, from: Point): Point | null {
  const { cellSize } = grid;
  const col = Math.floor(from.x / cellSize);
  const row = Math.floor(from.z / cellSize);
  let best: Point | null = null;
  let bestM = LOOK_AROUND_M;
  for (let ring = 0; (ring - 1) * cellSize < bestM; ring++) {
    for (let r = row - ring; r <= row + ring; r++) {
      const step = Math.abs(r - row) === ring || ring === 0 ? 1 : 2 * ring;
      for (let c = col - ring; c <= col + ring; c += step) {
        const x = (c + 0.5) * cellSize;
        const z = (r + 0.5) * cellSize;
        const metres = Math.hypot(x - from.x, z - from.z);
        if (metres < bestM && isReachable(grid, x, z)) {
          best = { x, z };
          bestM = metres;
        }
      }
    }
  }
  return best;
}

/** From the message to the first step the bot waits this long before it asks again. */
const ANSWER_MS = 600;
/** Walking pace of the few metres. */
const PACE_MPS = 5;

/** The reflex of one bot: whoever stands on ground that hurts, or fights there, walks off it before anything else. */
export class StepOff {
  private burning = false;
  private untilMs = -Infinity;

  /** `ground` of the zone; null = nothing there hurts, or not known yet. */
  constructor(public ground: HurtingGround | null = null) {}

  /** `hazard_state`. */
  onState(hazard: string | null): void {
    this.burning = hazard !== null;
  }

  /** A point = leave everything and go there, 'wait' = it is on its way there, null = live as usual. */
  tick(nowMs: number, own: Point & { moving: boolean }): Point | 'wait' | null {
    if (nowMs < this.untilMs) return 'wait';
    const { ground } = this;
    // Whoever walks over a crack is off it sooner by walking on.
    if (!ground || own.moving) return null;
    // The state is rounded to centimetres: burning on the very edge it seems to stand beside.
    const isOn =
      hurtsAt(ground, own.x, own.z) || (this.burning && !isReachable(ground.grid, own.x, own.z));
    const to = isOn ? wayOff(ground, own) : null;
    if (!to) return null;
    this.untilMs = nowMs + ANSWER_MS + (Math.hypot(to.x - own.x, to.z - own.z) / PACE_MPS) * 1000;
    return to;
  }
}
