/**
 * M6.1: canvas drawing of the quests on the maps (DOM glue, not unit-tested): the mark with a dark
 * halo, so it can be read on pale paving, a quiet one on the crisp disc of the trades (a halo around a
 * thin outline looked like a stain), and the area of a goal as a soft gold patch.
 */
import type { QuestHint } from '@ronnage/content-schema';
import type { QuestMarkKind } from '@ronnage/shared';
import { paintQuestMark } from '../ledger';

/** Quiet marks are smaller: nothing to do there now. */
const QUIET: ReadonlySet<QuestMarkKind> = new Set(['active', 'soon']);

export function drawQuestMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  kind: QuestMarkKind,
  width: number,
  lit = false,
): void {
  const size = QUIET.has(kind) ? width * 0.86 : kind === 'ready' ? width * 1.2 : width;
  if (QUIET.has(kind) && !lit) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, size * 0.56, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(14, 13, 12, 0.92)';
    ctx.fill();
    ctx.strokeStyle = '#8a7a5a';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
    paintQuestMark(ctx, kind, x, y, size * 0.92);
    return;
  }
  const halo = ctx.createRadialGradient(x, y, size * 0.25, x, y, size * 0.72);
  halo.addColorStop(0, lit ? 'rgba(255, 233, 172, 0.85)' : 'rgba(10, 9, 8, 0.72)');
  halo.addColorStop(1, 'rgba(10, 9, 8, 0)');
  ctx.save();
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(x, y, size * 0.72, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  paintQuestMark(ctx, kind, x, y, size);
}

/** A point is a gold dot in a ring of this radius (px). */
const POINT_RADIUS_PX = 7;
const QUIET_POINT_PX = 3.2;

/**
 * The area of a goal; `project` turns metres into px, `scale` = px per metre. `strong` = the quest the
 * player asked for, `quiet` = one more point of a quest that points elsewhere now.
 */
export function drawQuestArea(
  ctx: CanvasRenderingContext2D,
  hint: QuestHint,
  project: (x: number, z: number) => { sx: number; sy: number },
  scale: number,
  weight: 'normal' | 'strong' | 'quiet' = 'normal',
): void {
  const strong = weight === 'strong';
  if (hint.shape === 'point') {
    const { sx, sy } = project(hint.x, hint.z);
    ctx.save();
    const ring = (radius: number, fill: string, stroke: string, width: number) => {
      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.stroke();
    };
    if (weight === 'quiet') {
      ring(QUIET_POINT_PX, '#e3c377', 'rgba(62, 40, 8, 0.75)', 1.1);
      ctx.restore();
      return;
    }
    ring(POINT_RADIUS_PX, 'rgba(238, 196, 92, 0.35)', 'rgba(62, 40, 8, 0.85)', 1.4);
    ring(3, strong ? '#fff0c0' : '#f1d68e', '#3a2408', 1.4);
    ctx.restore();
    return;
  }
  ctx.save();
  ctx.beginPath();
  if (hint.shape === 'rect') {
    const { x, z, width, depth } = hint;
    const corners = [
      [x, z],
      [x + width, z],
      [x + width, z + depth],
      [x, z + depth],
    ] as const;
    corners.forEach(([cx, cz], i) => {
      const { sx, sy } = project(cx, cz);
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    });
    ctx.closePath();
    ctx.fillStyle = strong ? 'rgba(238, 196, 92, 0.3)' : 'rgba(238, 196, 92, 0.2)';
  } else {
    const { sx, sy } = project(hint.x, hint.z);
    const radius = Math.max(POINT_RADIUS_PX, hint.radius * scale);
    ctx.arc(sx, sy, radius, 0, Math.PI * 2);
    const patch = ctx.createRadialGradient(sx, sy, 0, sx, sy, radius);
    patch.addColorStop(0, strong ? 'rgba(240, 200, 98, 0.42)' : 'rgba(240, 200, 98, 0.3)');
    patch.addColorStop(1, strong ? 'rgba(240, 200, 98, 0.2)' : 'rgba(240, 200, 98, 0.12)');
    ctx.fillStyle = patch;
  }
  ctx.fill();
  // Light on dark: readable on the painted paper and on the minimap.
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(48, 32, 8, 0.6)';
  ctx.lineWidth = strong ? 4 : 3;
  ctx.stroke();
  ctx.setLineDash([6, 4]);
  ctx.strokeStyle = strong ? '#ffe39a' : '#f1d68e';
  ctx.lineWidth = strong ? 2 : 1.4;
  ctx.stroke();
  ctx.restore();
}
