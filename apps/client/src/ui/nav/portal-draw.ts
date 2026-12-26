/** R2.4: an open portal on the atlas: an arch full of light in the dark disc of the other signs. DOM glue, not unit-tested. */
import { OUTLINE_COLOR } from './palette';

/** A place on the maps (feature `portals`); only of what the character may go through at any time. */
export interface PortalPlace {
  readonly id: string;
  /** Localised name. */
  readonly label: string;
  readonly x: number;
  readonly z: number;
}

export const PORTAL_COLOR = '#8ff5e4';

function arch(ctx: CanvasRenderingContext2D, x: number, y: number, half: number, height: number) {
  const spring = y + height / 2 - (height - half);
  ctx.beginPath();
  ctx.moveTo(x - half, y + height / 2);
  ctx.lineTo(x - half, spring);
  ctx.arc(x, spring, half, Math.PI, 0);
  ctx.lineTo(x + half, y + height / 2);
}

export function drawPortalMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(6, 26, 28, 0.94)';
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  arch(ctx, x, y - radius * 0.02, radius * 0.42, radius * 1.12);
  ctx.closePath();
  ctx.fillStyle = 'rgba(95, 240, 220, 0.42)';
  ctx.fill();
  arch(ctx, x, y - radius * 0.02, radius * 0.42, radius * 1.12);
  ctx.lineWidth = radius * 0.24;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#e8e2d0';
  ctx.stroke();
  ctx.restore();
}
