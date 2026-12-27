/**
 * M4.19 after the merge with M4.18 (docs/modules/bots.md „Žhavá země“): ground that hurts, for bots that mind it.
 * The server leads a clicked path round it, but whoever stops there burns on. `pnpm loadtest` does not use this:
 * its bots stay as simple as they were. R2.1: the same reflex leaves attacks announced on the ground. P1: a gully is no goal
 * at any hour, and while its current runs nobody stops in it. No current takes a bot along (module `tide`), so it would stand
 * there like a post in a river, in the way of whoever wants to ride. Pure.
 */
import { decodeGroundRuns, type ContentBundle, type GroundType } from '@ronnage/content-schema';
import type { GroundMarkMessage } from '@ronnage/protocol';
import { insideMark, tideKindAt, wayOut, type PlacedMark, type Random } from '@ronnage/shared';
import { cellIndex, isReachable, type BotGrid, type Point } from './nav';
import { gullyRunsAt, SeaClock, zoneSeaOf, type ZoneSea } from './sea';

export interface HurtingGround {
  /** The zone without its hurting cells and their neighbours: `isReachable` = fit for a destination or a rest. */
  readonly grid: BotGrid;
  /** One byte per cell of `grid`: 1 = `balance.hazards` burns there. */
  readonly hurts: Uint8Array;
  /** P1: absent = a zone without a tide. */
  readonly sea?: ZoneSea;
}

/** Null when nothing in the zone hurts. */
export function hurtingGroundOf(content: ContentBundle, grid: BotGrid): HurtingGround | null {
  const rules = content.balance.hazards;
  const mapId = content.zones[grid.zoneId]?.map;
  const map = mapId === undefined ? undefined : content.maps[mapId];
  const sea = zoneSeaOf(content, grid.zoneId);
  if ((!rules && !sea) || !map) return null;
  const { ground } = map;
  const types = decodeGroundRuns(ground.runs, ground.cols * ground.rows);
  const burns = ground.palette.map((type: GroundType) => rules?.grounds[type] !== undefined);
  const { cols, rows, cellSize } = grid;
  const scale = ground.cell_size_m / cellSize;
  const hurts = new Uint8Array(cols * rows);
  const reachable = grid.reachable.slice();
  let some = false;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const cell = Math.floor(row / scale) * ground.cols + Math.floor(col / scale);
      const isBurning = burns[types[cell] as number] === true;
      const isGully =
        sea !== null &&
        tideKindAt(sea.ground, (col + 0.5) * cellSize, (row + 0.5) * cellSize) === 'gully';
      if (!isBurning && !isGully) continue;
      some = true;
      if (isBurning) hurts[row * cols + col] = 1;
      for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r++) {
        reachable.fill(0, r * cols + Math.max(0, col - 1), r * cols + Math.min(cols, col + 2));
      }
    }
  }
  return some ? { grid: { ...grid, reachable }, hurts, ...(sea ? { sea } : {}) } : null;
}

/** `worldMs` = the time of the world: P1, a gully whose current runs is no place to stand either; null = nobody knows it, then no gully runs. */
export function hurtsAt(
  { grid, hurts, sea }: HurtingGround,
  x: number,
  z: number,
  worldMs: number | null = null,
): boolean {
  const index = cellIndex(grid, x, z);
  if (index < 0) return false;
  return (
    hurts[index] === 1 || (sea !== undefined && worldMs !== null && gullyRunsAt(sea, worldMs, x, z))
  );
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

/** How long after a mark appears the bot moves (ms): like somebody who has to notice it first. */
const NOTICE_MS = { min: 400, max: 900 };
/** Longest way out it looks for (m). */
const LEAVE_MARK_M = 12;

/** A mark or a burning patch of a creature, by the clock of the bot. */
interface HostileMark {
  readonly place: PlacedMark;
  readonly noticedAtMs: number;
  readonly untilMs: number;
}

/**
 * The reflex of one bot: whoever stands in a mark that fills up, on ground that hurts, or fights there, walks off it before
 * anything else.
 */
export class StepOff {
  private burning = false;
  private untilMs = -Infinity;
  private readonly marks = new Map<number, HostileMark>();
  /** The mark it stepped out of: no way back in before that one is over. */
  private left: number | null = null;
  private leavingUntilMs = -Infinity;
  /** P1: what the server says about the time (`walkers`, `walker_state`). */
  readonly clock = new SeaClock();

  /**
   * `ground` of the zone; null = nothing there hurts, or not known yet. `grid` = where it may stand; null = this bot minds no
   * marks (`pnpm loadtest`). `random` = a stream of its own.
   */
  constructor(
    public ground: HurtingGround | null = null,
    public grid: BotGrid | null = null,
    private readonly random: Random = Math.random,
  ) {}

  /** `hazard_state`. */
  onState(hazard: string | null): void {
    this.burning = hazard !== null;
  }

  /** `ground_mark`; the same id again (after a `self`) is the same mark. */
  onMark(nowMs: number, message: GroundMarkMessage): void {
    if (message.side !== 'mob') return;
    const { id, shape, x, z, heading, remainingMs } = message;
    const noticedAtMs =
      this.marks.get(id)?.noticedAtMs ??
      nowMs + NOTICE_MS.min + this.random() * (NOTICE_MS.max - NOTICE_MS.min);
    this.marks.set(id, {
      place: { shape, x, z, heading },
      noticedAtMs,
      untilMs: nowMs + remainingMs,
    });
  }

  /** `ground_mark_end`. */
  onMarkEnd(id: number): void {
    this.marks.delete(id);
  }

  /** A point = leave everything and go there, 'wait' = it is on its way there, null = live as usual. */
  tick(nowMs: number, own: Point & { moving: boolean }): Point | 'wait' | null {
    const outOfMark = this.leaveMark(nowMs, own);
    if (outOfMark) return outOfMark;
    if (nowMs < this.untilMs) return 'wait';
    const { ground } = this;
    // Whoever walks over a crack is off it sooner by walking on.
    if (!ground || own.moving) return null;
    // The state is rounded to centimetres: burning on the very edge it seems to stand beside.
    const isOn =
      hurtsAt(ground, own.x, own.z, this.clock.worldMs(nowMs)) ||
      (this.burning && !isReachable(ground.grid, own.x, own.z));
    const to = isOn ? wayOff(ground, own) : null;
    if (!to) return null;
    this.untilMs = nowMs + ANSWER_MS + (Math.hypot(to.x - own.x, to.z - own.z) / PACE_MPS) * 1000;
    return to;
  }

  private leaveMark(nowMs: number, own: Point): Point | 'wait' | null {
    const { grid, marks } = this;
    if (!grid || marks.size === 0) return null;
    // Out of sight nobody says that a mark is over.
    for (const [id, { untilMs }] of marks) if (nowMs > untilMs) marks.delete(id);
    // Whoever sees the shape does not know the grace of the judge.
    const isIn = ({ place }: HostileMark, x: number, z: number) => insideMark(place, x, z, 0);
    const [id, mark] = [...marks].find(([, one]) => isIn(one, own.x, own.z)) ?? [];
    if (id === undefined || !mark) {
      return this.left !== null && marks.has(this.left) ? 'wait' : null;
    }
    if (nowMs < this.leavingUntilMs) return 'wait';
    if (nowMs < mark.noticedAtMs) return null;
    const all = [...marks.values()];
    // One it does not stand in could land on whoever crosses it.
    const beside = all.filter((one) => !isIn(one, own.x, own.z));
    const way = wayOut(mark.place, own, {
      walkable: (x, z) => isReachable(grid, x, z) && !beside.some((one) => isIn(one, x, z)),
      free: (x, z) => !all.some((one) => isIn(one, x, z)),
      maxM: LEAVE_MARK_M,
      graceM: 0,
    });
    if (!way) return null;
    this.left = id;
    this.leavingUntilMs = nowMs + ANSWER_MS + (way.m / PACE_MPS) * 1000;
    return { x: way.x, z: way.z };
  }
}
