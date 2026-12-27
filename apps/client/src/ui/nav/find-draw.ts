/** P1: today's find of the ebb on the maps: a shell in the dark disc of the other signs. DOM glue, not unit-tested. */
import { OUTLINE_COLOR } from './palette';

/** Where today's find lies (feature `finds`). */
export interface FindPlace {
  /** Localised name. */
  readonly label: string;
  readonly x: number;
  readonly z: number;
  /** The character is on the shore: the compass and the minimap lead there. Else only the atlas has it. */
  readonly near: boolean;
}

export const FIND_COLOR = '#ffd9a0';
const RIBS = 5;

export function drawFindMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(10, 30, 38, 0.94)';
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // A scallop: a fan over its foot, its ribs cut out.
  const foot = y + radius * 0.52;
  const fan = radius * 1.02;
  const half = Math.PI * 0.33;
  ctx.beginPath();
  ctx.moveTo(x, foot);
  ctx.arc(x, foot, fan, -Math.PI / 2 - half, -Math.PI / 2 + half);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = 'rgba(10, 30, 38, 0.9)';
  ctx.lineWidth = Math.max(0.8, radius * 0.09);
  for (let i = 1; i < RIBS; i += 1) {
    const angle = -Math.PI / 2 - half + (2 * half * i) / RIBS;
    ctx.beginPath();
    ctx.moveTo(x, foot);
    ctx.lineTo(x + Math.cos(angle) * fan, foot + Math.sin(angle) * fan);
    ctx.stroke();
  }
  ctx.restore();
}
