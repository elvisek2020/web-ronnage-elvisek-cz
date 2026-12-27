/** R2.4: an open portal on the atlas: an arch full of light in the dark disc of the other signs. DOM glue, not unit-tested. */
import { OUTLINE_COLOR } from './palette';

/** A place on the maps (feature `portals`); only of what the character may go through at any time. */
export interface PortalPlace {
  readonly id: string;
  /** Localised name. */
  readonly label: string;
  readonly x: number;
  readonly z: number;
  /** P1: a boat, and where it goes: a dotted line instead of an arch. */
  readonly boatTo?: { readonly x: number; readonly z: number };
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

/** P1: a boat that takes passengers, in the same dark disc. */
export function drawBoatMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(6, 26, 28, 0.94)';
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.strokeStyle = '#f4ecd6';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // Hull, mast and sail.
  const r = radius;
  ctx.fillStyle = '#e8e2d0';
  ctx.beginPath();
  ctx.moveTo(-r * 0.66, r * 0.16);
  ctx.lineTo(r * 0.66, r * 0.16);
  ctx.quadraticCurveTo(r * 0.5, r * 0.56, r * 0.26, r * 0.56);
  ctx.lineTo(-r * 0.3, r * 0.56);
  ctx.quadraticCurveTo(-r * 0.54, r * 0.5, -r * 0.66, r * 0.16);
  ctx.closePath();
  ctx.moveTo(-r * 0.02, -r * 0.68);
  ctx.lineTo(r * 0.46, r * 0.02);
  ctx.lineTo(-r * 0.02, r * 0.02);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
