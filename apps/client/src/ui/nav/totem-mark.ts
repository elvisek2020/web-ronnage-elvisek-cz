/**
 * The mark of a totem of the hall of fame (docs/modules/client-fame.md): its post with the three wreaths, gold, pale
 * and green, in the dark disc of the people's marks. One drawing for the minimap, the atlas and its legend.
 */
import { s } from '../ledger/build';

/** On a grid of 24: the post, and the wreaths from the first place down. */
const POST = { x: 10.2, y: 1, width: 3.6, height: 22, color: '#a3754a' } as const;
const WREATHS = [
  { y: 4.7, r: 4.3, color: '#f0c44c' },
  { y: 12.6, r: 3.6, color: '#efece0' },
  { y: 19.9, r: 3.6, color: '#93bb52' },
] as const;

export function totemIcon(className = 'totem-icon'): SVGSVGElement {
  const { color, ...post } = POST;
  return s(
    'svg',
    { viewBox: '0 0 24 24', class: className, 'aria-hidden': 'true', focusable: 'false' },
    s('rect', { ...post, fill: color }),
    ...WREATHS.map(({ y, r, color: fill }) => s('circle', { cx: 12, cy: y, r, fill })),
  );
}

/** The mark centred at (x, y), `radius` of the disc in CSS px. */
export function drawTotemMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  rim: string,
  lit = false,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(14, 13, 12, 0.92)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = lit ? '#ffe9ac' : rim;
  ctx.stroke();
  const scale = (radius * 1.62) / 24;
  ctx.translate(x - 12 * scale, y - 12 * scale);
  ctx.scale(scale, scale);
  ctx.fillStyle = POST.color;
  ctx.fillRect(POST.x, POST.y, POST.width, POST.height);
  for (const wreath of WREATHS) {
    ctx.beginPath();
    ctx.arc(12, wreath.y, wreath.r, 0, Math.PI * 2);
    ctx.fillStyle = wreath.color;
    ctx.fill();
  }
  ctx.restore();
}
