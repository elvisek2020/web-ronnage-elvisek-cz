/**
 * Canvas glue of the zone raster (DOM only, not unit-tested): replays a `RasterSpec` into an
 * offscreen canvas once per scene. The minimap and the zone map draw parts of it scaled.
 */
import type { RasterSpec } from './raster-spec';

export function paintRaster(spec: RasterSpec): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = spec.widthPx;
  canvas.height = spec.heightPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.fillStyle = spec.background;
  ctx.fillRect(0, 0, spec.widthPx, spec.heightPx);
  for (const op of spec.ops) {
    ctx.fillStyle = op.color;
    switch (op.kind) {
      case 'rect':
        ctx.fillRect(op.x, op.y, op.w, op.h);
        break;
      case 'dot':
        ctx.beginPath();
        ctx.arc(op.cx, op.cy, op.r, 0, Math.PI * 2);
        ctx.fill();
        break;
      case 'box':
        ctx.save();
        ctx.translate(op.cx, op.cy);
        ctx.rotate(op.angle);
        ctx.fillRect(-op.w / 2, -op.h / 2, op.w, op.h);
        ctx.restore();
        break;
    }
  }
  return canvas;
}
