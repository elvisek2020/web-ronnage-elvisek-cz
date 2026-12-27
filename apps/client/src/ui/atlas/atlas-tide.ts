/**
 * P1 (docs/milestones/T1.md §7.4, 11): what the tide adds to the painted map: small arrows along the gullies, the way the flood runs, and the boats as a
 * dotted line. The places are pure (tested), the drawing is glue.
 */
import type { OpenGully } from '@ronnage/shared';
import type { PortalPlace } from '../nav/portal-draw';

/** Between two arrows, and from both ends of a gully (m). */
const ARROW_STEP_M = 30;
const ARROW_END_M = 12;

export interface GullyArrow {
  readonly x: number;
  readonly z: number;
  /** Direction of the flood on the map (0 = east, clockwise). */
  readonly angle: number;
  readonly halfM: number;
}

export function gullyArrows(gullies: readonly OpenGully[]): GullyArrow[] {
  return gullies.flatMap(({ halfM, line }) => {
    const out: GullyArrow[] = [];
    const steps = line.slice(1).map((to, i) => {
      const [x, z] = line[i]!;
      const [dx, dz] = [to[0] - x, to[1] - z];
      return { x, z, dx, dz, length: Math.hypot(dx, dz) };
    });
    const whole = steps.reduce((sum, { length }) => sum + length, 0);
    let from = 0;
    let next = ARROW_END_M;
    for (const { dx, dz, length, x, z } of steps) {
      for (; next < from + length && next <= whole - ARROW_END_M; next += ARROW_STEP_M) {
        const t = (next - from) / length;
        out.push({ x: x + dx * t, z: z + dz * t, angle: Math.atan2(dz, dx), halfM });
      }
      from += length;
    }
    return out;
  });
}

export function drawGullyArrows(
  ctx: CanvasRenderingContext2D,
  arrows: readonly GullyArrow[],
  pxPerM: number,
): void {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const { angle, halfM, x, z } of arrows) {
    const [long, wide] = [halfM * 0.95 * pxPerM, halfM * 0.42 * pxPerM];
    ctx.save();
    ctx.translate(x * pxPerM, z * pxPerM);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(-long, 0);
    ctx.lineTo(long, 0);
    ctx.moveTo(long - wide, -wide);
    ctx.lineTo(long, 0);
    ctx.lineTo(long - wide, wide);
    ctx.strokeStyle = 'rgba(22, 58, 62, 0.72)';
    ctx.lineWidth = Math.max(1, halfM * 0.17 * pxPerM);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

export interface BoatWay {
  readonly from: { readonly x: number; readonly z: number };
  readonly to: { readonly x: number; readonly z: number };
}

/** Both landings of a boat this close to each other are one way there and back (m). */
const SAME_LANDING_M = 20;

/** Every way of a boat once: the boat back goes the same water. */
export function boatWays(places: readonly PortalPlace[]): BoatWay[] {
  const near = (a: { x: number; z: number }, b: { x: number; z: number }) =>
    Math.hypot(a.x - b.x, a.z - b.z) <= SAME_LANDING_M;
  const ways: BoatWay[] = [];
  for (const { boatTo, x, z } of places) {
    if (!boatTo) continue;
    // To the boat that waits there, not to the planks one steps out on.
    const to = places.find((other) => other.boatTo && near(other, boatTo)) ?? boatTo;
    if (ways.some((way) => near(way.from, to) && near(way.to, { x, z }))) continue;
    ways.push({ from: { x, z }, to: { x: to.x, z: to.z } });
  }
  return ways;
}

/** The dotted line between two landings on the screen. */
export function drawBoatWay(
  ctx: CanvasRenderingContext2D,
  from: { readonly sx: number; readonly sy: number },
  to: { readonly sx: number; readonly sy: number },
): void {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.setLineDash([0.1, 9]);
  ctx.beginPath();
  ctx.moveTo(from.sx, from.sy);
  // A little aside, as a boat goes round what lies in the way.
  const [dx, dy] = [to.sx - from.sx, to.sy - from.sy];
  ctx.quadraticCurveTo(
    (from.sx + to.sx) / 2 - dy * 0.12,
    (from.sy + to.sy) / 2 + dx * 0.12,
    to.sx,
    to.sy,
  );
  ctx.strokeStyle = 'rgba(24, 30, 32, 0.75)';
  ctx.lineWidth = 5.5;
  ctx.stroke();
  ctx.strokeStyle = '#f4ecd6';
  ctx.lineWidth = 3.4;
  ctx.stroke();
  ctx.restore();
}
