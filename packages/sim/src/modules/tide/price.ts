/**
 * What flooded ground costs whoever clicks (ADR 0095 point 5): a metre of it counts as many metres as it takes time, so a way goes over the ridges by
 * itself. It is never a wall, and it follows the clock and the level.
 */
import { TIDE_KINDS } from '@ronnage/content-schema';
import { isCovered, TIDE_COVER_STEPS, type TideGround } from '@ronnage/shared';
import type { SimContext, World } from '../../core';
import { runStateOf } from '../locomotion';
import { registerGroundPrice, type GroundPrice } from '../movement';
import { isBot } from '../presence';
import { navGridFor } from '../spatial';
import { tideGroundFor } from './api';
import { seaOf, stepInWater } from './sea';

const prices = new WeakMap<TideGround, GroundPrice>();
const NOTHING: readonly number[] = [];

/**
 * What a metre of a running gully costs on top, whoever walks and however fast: a way along it would end somewhere else. Little enough to cross one
 * wherever it lies, enough to walk beside it.
 */
const RUNNING_GULLY_M = 1;

/**
 * Codes of the cells: a shoal has its number of `TideGround.cover`, a gully one behind them, from when on it is under water in coarser parts
 * (`joinAvoided` needs a few numbers for ground that hurts).
 */
const GULLY_STEPS = 50;
const codeOf = (kind: number, cover: number): number =>
  cover === 0 || TIDE_KINDS[kind] !== 'gully'
    ? cover
    : TIDE_COVER_STEPS + Math.ceil((cover * GULLY_STEPS) / TIDE_COVER_STEPS);
const coverOf = (code: number): number =>
  code <= TIDE_COVER_STEPS ? code : ((code - TIDE_COVER_STEPS) * TIDE_COVER_STEPS) / GULLY_STEPS;

/** The ground on the cells the ways are searched on. */
function priceOf(ground: TideGround, { content }: SimContext, zoneId: string): GroundPrice {
  const { cellSize, cols, rows } = navGridFor(content, zoneId);
  const scale = ground.cellSize / cellSize;
  const cells = new Uint8Array(cols * rows);
  const { c0, r0, c1, r1 } = ground.bounds;
  const bounds = {
    c0: Math.floor(c0 * scale),
    r0: Math.floor(r0 * scale),
    c1: Math.min(cols, Math.ceil((c1 + 1) * scale)) - 1,
    r1: Math.min(rows, Math.ceil((r1 + 1) * scale)) - 1,
  };
  for (let row = bounds.r0; row <= bounds.r1; row++) {
    const from = Math.floor(row / scale) * ground.cols;
    for (let col = bounds.c0; col <= bounds.c1; col++) {
      const cell = from + Math.floor(col / scale);
      cells[row * cols + col] = codeOf(ground.kinds[cell] as number, ground.cover[cell] as number);
    }
  }
  return {
    cells,
    bounds,
    extraMetres(ctx, entity) {
      const sea = seaOf(ctx, zoneId);
      const run = runStateOf(ctx.world, ctx.clock.nowMs, entity);
      // Creatures are at home there. Whoever fights walks, and no current takes him.
      if (!sea || sea.now.share === 0 || !run || run.locked) return NOTHING;
      const step = run.active ? stepInWater(ctx, sea, entity) : null;
      const { player_speed_mps: walkMps, run_factor: runFactor } = ctx.content.balance.movement;
      const slower = step === null ? 0 : Math.max(0, (walkMps * runFactor) / step - 1);
      const carried = sea.now.flow === 0 || isBot(ctx.world, entity) ? 0 : RUNNING_GULLY_M;
      if (slower + carried === 0) return NOTHING;
      return Array.from({ length: TIDE_COVER_STEPS + GULLY_STEPS + 1 }, (_, code) => {
        if (!isCovered(coverOf(code), sea.now.share)) return 0;
        return code > TIDE_COVER_STEPS ? slower + carried : slower;
      });
    },
  };
}

/** @internal */
export function registerPriceOfWater(world: World): void {
  registerGroundPrice(world, (ctx, zoneId) => {
    const ground = tideGroundFor(ctx.content, zoneId);
    if (!ground || ground.bounds.c1 < ground.bounds.c0) return null;
    let price = prices.get(ground);
    if (!price) prices.set(ground, (price = priceOf(ground, ctx, zoneId)));
    return price;
  });
}
