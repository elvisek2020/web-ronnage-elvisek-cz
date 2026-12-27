/**
 * R2.3: canvas drawing of the step of an event (DOM glue, not unit-tested): its ground as a soft ember patch, its sign (a flame in a
 * dark disc, like the star of a rare creature) and one open fire (the flame alone).
 */
import type { EventPlace } from './event-places';
import { OUTLINE_COLOR } from './palette';

const MIN_RADIUS_PX = 8;

export function drawEventArea(
  ctx: CanvasRenderingContext2D,
  { kind, radius, x, z }: EventPlace,
  project: (x: number, z: number) => { sx: number; sy: number },
  scale: number,
): void {
  if (kind !== 'step') return;
  const { sx, sy } = project(x, z);
  const r = Math.max(MIN_RADIUS_PX, radius * scale);
  ctx.save();
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, Math.PI * 2);
  const patch = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
  patch.addColorStop(0, 'rgba(255, 122, 58, 0.36)');
  patch.addColorStop(1, 'rgba(255, 96, 40, 0.14)');
  ctx.fillStyle = patch;
  ctx.fill();
  // Light on dark, as the areas of the quests; other dashes, so that it is not the colour alone.
  ctx.strokeStyle = 'rgba(48, 16, 6, 0.65)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.setLineDash([2, 5]);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#ffab7e';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

function flame(ctx: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  ctx.beginPath();
  ctx.moveTo(x + size * 0.12, y - size);
  ctx.bezierCurveTo(
    x + size * 0.2,
    y - size * 0.35,
    x + size * 0.85,
    y - size * 0.15,
    x + size * 0.6,
    y + size * 0.5,
  );
  ctx.bezierCurveTo(
    x + size * 0.4,
    y + size,
    x - size * 0.4,
    y + size,
    x - size * 0.6,
    y + size * 0.5,
  );
  ctx.bezierCurveTo(
    x - size * 0.8,
    y,
    x - size * 0.4,
    y - size * 0.1,
    x - size * 0.35,
    y - size * 0.5,
  );
  ctx.bezierCurveTo(
    x - size * 0.15,
    y - size * 0.3,
    x - size * 0.05,
    y - size * 0.6,
    x + size * 0.12,
    y - size,
  );
  ctx.closePath();
}

export function drawFireMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
): void {
  ctx.save();
  flame(ctx, x, y, size);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fill();
  flame(ctx, x, y + size * 0.32, size * 0.5);
  ctx.fillStyle = '#ffe2a0';
  ctx.fill();
  ctx.restore();
}

/** P5: a storm lantern nobody has lit: dark glass in a bright frame, so it asks for light and does not look like a fire. */
export function drawDarkLampMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
): void {
  const half = size * 0.52;
  const [top, bottom] = [y - size * 0.5, y + size * 0.72];
  const line = Math.max(size * 0.26, 1.6);
  const frame = () => {
    ctx.beginPath();
    ctx.rect(x - half, top, half * 2, bottom - top);
    // The handle.
    ctx.moveTo(x + half * 0.72, top);
    ctx.arc(x, top, half * 0.72, 0, Math.PI, true);
  };
  ctx.save();
  ctx.lineJoin = 'round';
  frame();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = line + 2.4;
  ctx.stroke();
  ctx.fillStyle = 'rgba(20, 24, 34, 0.95)';
  ctx.fill();
  frame();
  ctx.strokeStyle = color;
  ctx.lineWidth = line;
  ctx.stroke();
  ctx.restore();
}

export function drawEventMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(30, 12, 6, 0.94)';
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.75;
  ctx.stroke();
  flame(ctx, x, y, radius * 0.66);
  ctx.fillStyle = color;
  ctx.fill();
  flame(ctx, x, y + radius * 0.2, radius * 0.33);
  ctx.fillStyle = '#ffe2a0';
  ctx.fill();
  ctx.restore();
}
