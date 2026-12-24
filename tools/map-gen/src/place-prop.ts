/** Single things on the coast (split out of ./south-land in M6.4: ./west and ./east place them as well). */
import type { PropModel } from '@ronnage/content-schema';
import { distanceToSegment, polylineBounds } from './canvas';
import { rect, type Point } from './layout';
import type { PropSpec } from './prop-spec';
import { disc, round2, type SouthCtx } from './south-canvas';

/** A thing where nothing stands in its way. What is solid closes later (./south-solid `blockSolids`). */
export function place(
  ctx: SouthCtx,
  model: PropModel,
  x: number,
  z: number,
  rotationDeg = 0,
  style?: PropSpec['style'],
): boolean {
  if (!ctx.isFree(x, z, 0.6)) return false;
  const size = model === 'clothes_line' ? { width: 5, height: 2.15 } : {};
  ctx.props.push({
    model,
    x,
    z,
    ...(rotationDeg ? { rotationDeg } : {}),
    ...(style ? { style } : {}),
    ...size,
  });
  return true;
}

export function campfire(ctx: SouthCtx, x: number, z: number): void {
  ctx.props.push({ model: 'campfire', x, z });
  disc(ctx.canvas, x, z, 0.6);
}

/** A fence along a → b (≤ 12 m pieces, blocked line), like the fences of the north. */
export function fence(ctx: SouthCtx, a: Point, b: Point): void {
  const { canvas, props } = ctx;
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  canvas.forRect(polylineBounds([a, b], 1), (index, x, z) => {
    if (distanceToSegment(x, z, a, b) <= 0.3) canvas.blocked[index] = 1;
  });
  const count = Math.ceil(length / 12);
  for (let k = 0; k < count; k++) {
    const t = (k + 0.5) / count;
    props.push({
      model: 'fence',
      x: round2(a.x + (b.x - a.x) * t),
      z: round2(a.z + (b.z - a.z) * t),
      rotationDeg: round2((Math.atan2(b.z - a.z, b.x - a.x) * 180) / Math.PI),
      width: round2(length / count),
      depth: 0.3,
      height: 1.2,
    });
  }
}

/** A garden wall a → b along one axis, 0.6 m wide, in pieces of about 4 m. */
export function gardenWall(ctx: SouthCtx, x0: number, z0: number, x1: number, z1: number): void {
  const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
  const length = alongX ? x1 - x0 : z1 - z0;
  const count = Math.max(1, Math.round(length / 4.4));
  for (let k = 0; k < count; k++) {
    const mid = ((k + 0.5) / count) * length;
    const x = alongX ? x0 + mid : x0;
    const z = alongX ? z0 : z0 + mid;
    const half = length / count / 2;
    const area = alongX
      ? rect(x - half, z - 0.3, x + half, z + 0.3)
      : rect(x - 0.3, z - half, x + 0.3, z + half);
    if (!ctx.isFreeRect(area, 0)) continue;
    ctx.canvas.paint(area, null, 1);
    ctx.props.push({
      model: 'hedge',
      style: 'stone_base',
      x: round2(x),
      z: round2(z),
      ...(alongX ? {} : { rotationDeg: 90 }),
      width: round2(2 * half),
      depth: 0.6,
      height: 0.85,
    });
  }
}
