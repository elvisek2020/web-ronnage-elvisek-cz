/** M6.5 (docs/modules/client-chest.md): the small chest at the mark of a keeper on the atlas; its legend and tooltip have the icon. */
const WOOD = '#d08a4a';
const IRON = '#dce9f6';
const EDGE = 'rgba(14, 13, 12, 0.95)';

/** Over the lower right edge of a mark with this middle and size (`drawMark`, CSS px). */
export function drawChestSign(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
): void {
  // The dark disc of a person reaches about twice as far as the size of its sign.
  const width = Math.max(10, radius * 2.1);
  const height = width * 0.74;
  const left = Math.round(x + radius * 0.95);
  const top = Math.round(y + radius * 0.45);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(left, top, width, height, [width * 0.3, width * 0.3, 1, 1]);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = EDGE;
  ctx.stroke();
  ctx.fillStyle = WOOD;
  ctx.fill();
  ctx.fillStyle = IRON;
  ctx.fillRect(left, top + height * 0.42, width, 1);
  ctx.fillRect(left + width / 2 - 1, top + height * 0.32, 2, height * 0.36);
  ctx.restore();
}
