/**
 * Canvas drawing shared by the minimap and the zone map (DOM glue, not unit-tested): mark shapes,
 * the self arrow and the backing-store sizing. Coordinates are CSS pixels (the context is scaled
 * by the device pixel ratio).
 */
import type { MarkStyle } from './marks';
import { drawDarkLampMark, drawEventMark, drawFireMark } from './event-draw';
import { drawFindMark } from './find-draw';
import { drawFriendMark, FRIEND_SIZE } from './friend-draw';
import { drawPortalMark } from './portal-draw';
import { drawQuestMark } from './quest-draw';
import { drawRoleMark } from './role-icons';
import { drawTotemMark } from './totem-mark';
import { DEAD_ALPHA, OUTLINE_COLOR, SELF_COLOR, TARGET_RING_COLOR } from './palette';

/** M6.1: width of a quest mark in sizes of a dot (18 px on the minimap). */
const QUEST_MARK_SIZE = 4.6;

/** D1: a friend who fell is still to be found. */
const FRIEND_FADED_ALPHA = 0.6;

/** Highest device pixel ratio the map canvases render at. */
export const MAX_DPR = 2;

export function devicePixelRatioCapped(): number {
  const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  return Math.min(Math.max(ratio, 1), MAX_DPR);
}

/**
 * Matches the canvas backing store to its CSS size × DPR and returns a context in CSS pixels, or
 * null when the canvas is not laid out (hidden) or has no 2D context.
 */
export function prepareCanvas(
  canvas: HTMLCanvasElement,
): { ctx: CanvasRenderingContext2D; width: number; height: number } | null {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width <= 0 || height <= 0) return null;
  const dpr = devicePixelRatioCapped();
  const backingW = Math.round(width * dpr);
  const backingH = Math.round(height * dpr);
  if (canvas.width !== backingW) canvas.width = backingW;
  if (canvas.height !== backingH) canvas.height = backingH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

/** One mark (dot, diamond, triangle, stone, flag or town icon) centred at (x, y), `size` = radius. */
export function drawMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  style: MarkStyle,
  fullSize: number,
): void {
  const size = style.small ? fullSize * 0.7 : fullSize;
  if (style.shape === 'person') {
    // The drawing needs about 12 px to be told apart: twice the size of a dot.
    if (style.role) drawRoleMark(ctx, x, y, style.role, size * 2, style.color, style.ring);
    return;
  }
  if (style.shape === 'quest') {
    if (style.quest) drawQuestMark(ctx, x, y, style.quest, size * QUEST_MARK_SIZE, style.ring);
    return;
  }
  if (style.shape === 'totem') {
    drawTotemMark(ctx, x, y, size * 2, style.color, style.ring);
    return;
  }
  if (style.shape === 'rare') {
    drawRareMark(ctx, x, y, size * 1.9, style.color);
    return;
  }
  if (style.shape === 'event') {
    drawEventMark(ctx, x, y, size * 2.1, style.color);
    return;
  }
  if (style.shape === 'fire') {
    drawFireMark(ctx, x, y, size * 1.5, style.color);
    return;
  }
  if (style.shape === 'dark_lamp') {
    drawDarkLampMark(ctx, x, y, size * 1.5, style.color);
    return;
  }
  if (style.shape === 'find') {
    drawFindMark(ctx, x, y, size * 1.9, style.color);
    return;
  }
  if (style.shape === 'friend') {
    ctx.save();
    if (style.faded) ctx.globalAlpha = FRIEND_FADED_ALPHA;
    const { color, sign = '', toward } = style;
    drawFriendMark(ctx, x, y, size * FRIEND_SIZE, { color, sign, toward });
    ctx.restore();
    if (style.ring) drawRing(ctx, x, y, size * FRIEND_SIZE + 3);
    return;
  }
  if (style.shape === 'portal') {
    drawPortalMark(ctx, x, y, size * 1.9, style.color);
    return;
  }
  ctx.save();
  if (style.faded) ctx.globalAlpha = DEAD_ALPHA;
  ctx.fillStyle = style.color;
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.25;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  switch (style.shape) {
    case 'circle':
      ctx.arc(x, y, size, 0, Math.PI * 2);
      break;
    case 'diamond':
      ctx.moveTo(x, y - size * 1.2);
      ctx.lineTo(x + size, y);
      ctx.lineTo(x, y + size * 1.2);
      ctx.lineTo(x - size, y);
      ctx.closePath();
      break;
    case 'triangle':
      ctx.moveTo(x, y - size * 1.25);
      ctx.lineTo(x + size * 1.15, y + size * 0.85);
      ctx.lineTo(x - size * 1.15, y + size * 0.85);
      ctx.closePath();
      break;
    case 'waystone': {
      // A standing stone: tall narrow triangle.
      ctx.moveTo(x, y - size * 1.5);
      ctx.lineTo(x + size * 0.7, y + size * 0.8);
      ctx.lineTo(x - size * 0.7, y + size * 0.8);
      ctx.closePath();
      break;
    }
    case 'flag': {
      // A pennant on a pole standing at (x, y).
      const top = y - size * 2.6;
      ctx.moveTo(x - size * 0.18, y);
      ctx.lineTo(x - size * 0.18, top);
      ctx.lineTo(x + size * 1.7, top + size * 0.75);
      ctx.lineTo(x + size * 0.18, top + size * 1.5);
      ctx.lineTo(x + size * 0.18, y);
      ctx.closePath();
      break;
    }
    case 'town': {
      // House: square body and a roof.
      const s = size;
      ctx.moveTo(x - s, y + s);
      ctx.lineTo(x - s, y - s * 0.2);
      ctx.lineTo(x, y - s * 1.2);
      ctx.lineTo(x + s, y - s * 0.2);
      ctx.lineTo(x + s, y + s);
      ctx.closePath();
      break;
    }
  }
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  if (style.ring) drawRing(ctx, x, y, size + 4);
}

/** The selected target. */
function drawRing(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  ctx.save();
  ctx.strokeStyle = TARGET_RING_COLOR;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** M4.18: a star in a dark disc with a gold rim: no other mark of the maps looks like it. */
function drawRareMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(26, 13, 6, 0.94)';
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.75;
  ctx.stroke();
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const reach = radius * (i % 2 === 0 ? 0.74 : 0.31);
    const angle = (i * Math.PI) / 5;
    ctx.lineTo(x + Math.sin(angle) * reach, y - Math.cos(angle) * reach);
  }
  ctx.closePath();
  ctx.fillStyle = '#ffe07a';
  ctx.fill();
  ctx.restore();
}

/** M4.15: a short outlined text (distance of the destination), centred at (x, y). */
export function drawMapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  sizePx = 11,
): void {
  ctx.save();
  ctx.font = `700 ${sizePx}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(8, 10, 12, 0.9)';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

/** The own character: an arrow at (x, y) pointing `angle` (clockwise from up). */
export function drawSelfArrow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  size: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, -size * 1.3);
  ctx.lineTo(size, size);
  ctx.lineTo(0, size * 0.45);
  ctx.lineTo(-size, size);
  ctx.closePath();
  ctx.lineJoin = 'round';
  // A dark rim outside the arrow: it is small and stands on pale paving.
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = SELF_COLOR;
  ctx.fill();
  ctx.restore();
}
