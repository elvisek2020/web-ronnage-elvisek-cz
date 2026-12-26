/**
 * Canvas side of the sea beyond the zone (`atlas-sea.ts`): keeps its painted pieces, lays them round the sheet of the
 * atlas and under the minimap, and draws the waves over the whole sea, in the zone and out of it, so no line shows
 * where the zone ends. Everything stands in metres of the world and moves with the map.
 */
import type { ZoneScene } from '@ronnage/content-schema';
import type { FogGrid } from '../nav/fog';
import { paperOf, type ShownFog } from '../nav/known-regions';
import { OUTER_SEA_RUN_M, PARCHMENT, SEA_PERIOD_M } from './atlas-closed';
import {
  createSeaPainter,
  OUTER_FOG_CELL_M,
  outerFog,
  type OuterFog,
  SEA_OVERLAP_M,
  seaWaves,
  type SeaPiece,
  type SeaShore,
} from './atlas-sea';

/** Part of the world on the screen (m). */
export interface WorldBox {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

/** Colour of the waves drawn on open water. */
const WAVE_INK = 'rgba(32, 58, 74, 0.38)';
/** The tile of the open sea is drawn from a copy of half the size below this many pixels of the screen per pixel. */
const HALF_BELOW = 0.6;

/** The paper over unseen water covers the ink of its shore too (m). */
const VEIL_NORTH_M = 3;

type Picture = { readonly piece: SeaPiece; readonly canvas: HTMLCanvasElement };

export interface AtlasSea {
  readonly shore: SeaShore;
  /** Paints up to `rows` more rows; true when everything is there. */
  step(rows: number): boolean;
  readonly painted: boolean;
  /** Draws the water beyond the zone; `ctx` stands in metres, `pxPerM` = pixels of the canvas per metre. */
  draw(ctx: CanvasRenderingContext2D, box: WorldBox, pxPerM: number): void;
  /**
   * Waves of one size on the screen (`ctx` in px of the view, `scale` px per metre from `origin`), either in the zone
   * or beyond it; `known` = has somebody been there.
   */
  waves(
    ctx: CanvasRenderingContext2D,
    box: WorldBox,
    origin: { readonly sx: number; readonly sy: number },
    scale: number,
    inZone: boolean,
    known: (x: number, z: number) => boolean,
  ): void;
  /** Unpainted paper over the sea nobody has seen from the shore; runs out into the parchment. */
  veil(
    ctx: CanvasRenderingContext2D,
    box: WorldBox,
    fog: FogGrid | ShownFog,
    version: number,
  ): void;
  dispose(): void;
}

export function createAtlasSea(scene: ZoneScene): AtlasSea | null {
  let painter = createSeaPainter(scene);
  if (!painter) return null;
  const { shore, openFrom, pxPerM: k } = painter;
  const { widthM, depthM } = shore;
  const waves = seaWaves(scene, shore);
  let pictures: Picture[] = [];
  let half: HTMLCanvasElement | null = null;
  let veilCanvas: HTMLCanvasElement | null = null;
  let veilOf: OuterFog | null = null;
  let veilVersion = Number.NaN;

  const canvasOf = (width: number, height: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  };

  const keep = (pieces: readonly SeaPiece[]) => {
    pictures = pieces.map((piece) => {
      const canvas = canvasOf(piece.width, piece.height);
      canvas
        .getContext('2d')
        ?.putImageData(new ImageData(piece.data, piece.width, piece.height), 0, 0);
      return { piece: { ...piece, data: new Uint8ClampedArray(0) }, canvas };
    });
    const open = pictures.find(({ piece }) => piece.kind === 'open');
    if (!open) return;
    half = canvasOf(open.canvas.width >> 1, open.canvas.height >> 1);
    const ctx = half.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(open.canvas, 0, 0, half.width, half.height);
  };

  return {
    shore,
    get painted() {
      return painter === null;
    },
    step(rows) {
      if (!painter) return true;
      if (!painter.step(rows)) return false;
      keep(painter.pieces);
      painter = null;
      return true;
    },
    draw(ctx, box, pxPerM) {
      if (pictures.length === 0) return;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      const seen = (x: number, z: number, w: number, h: number) =>
        x < box.x1 && x + w > box.x0 && z < box.z1 && z + h > box.z0;
      const lay = (canvas: HTMLCanvasElement, piece: SeaPiece, x: number, z = piece.z) => {
        const [w, h] = [piece.width / k, piece.height / k];
        if (seen(x, z, w, h)) ctx.drawImage(canvas, x, z, w, h);
      };
      const open = pictures.find(({ piece }) => piece.kind === 'open');
      if (open && box.z1 > openFrom) {
        const canvas = half && pxPerM / k < HALF_BELOW ? half : open.canvas;
        ctx.save();
        ctx.beginPath();
        ctx.rect(box.x0 - 1, openFrom, box.x1 - box.x0 + 2, box.z1 - openFrom + 1);
        ctx.clip();
        const first = (at: number) => Math.floor(at / SEA_PERIOD_M) * SEA_PERIOD_M;
        for (let z = first(Math.max(openFrom, box.z0)); z < box.z1; z += SEA_PERIOD_M) {
          for (let x = first(box.x0); x < box.x1; x += SEA_PERIOD_M) {
            const under =
              x >= 0 && x + SEA_PERIOD_M <= widthM && z >= 0 && z + SEA_PERIOD_M <= depthM;
            if (!under) lay(canvas, open.piece, x, z);
          }
        }
        ctx.restore();
      }
      for (const { piece, canvas } of pictures) {
        if (piece.kind === 'open') continue;
        if (piece.kind === 'coast') {
          // The part that repeats, from the frame inwards: every one lies over the end of the one before.
          const [w, h] = [SEA_PERIOD_M + 2 * SEA_OVERLAP_M, piece.height / k];
          const from = piece.side < 0 ? 0 : OUTER_SEA_RUN_M;
          const gap = piece.side < 0 ? -box.x0 : box.x1 - widthM;
          const times = Math.ceil((gap - OUTER_SEA_RUN_M) / SEA_PERIOD_M) - 1;
          for (let n = times; n > 0; n--) {
            const x = piece.x + from + piece.side * n * SEA_PERIOD_M;
            if (seen(x, piece.z, w, h))
              ctx.drawImage(canvas, from * k, 0, w * k, piece.height, x, piece.z, w, h);
          }
        }
        lay(canvas, piece, piece.x);
      }
      ctx.restore();
    },
    waves(ctx, box, origin, scale, inZone, known) {
      ctx.save();
      ctx.strokeStyle = WAVE_INK;
      ctx.lineWidth = 1.2;
      ctx.lineCap = 'round';
      waves(box, scale, inZone, (x, z) => {
        if (!known(x, z)) return;
        const [sx, sy] = [origin.sx + x * scale, origin.sy + z * scale];
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(sx + 5, sy - 4, sx + 10, sy);
        ctx.quadraticCurveTo(sx + 15, sy + 4, sx + 20, sy);
        ctx.stroke();
      });
      ctx.restore();
    },
    veil(ctx, box, fog, version) {
      if (version !== veilVersion || !veilOf) {
        veilVersion = version;
        veilOf = outerFog(shore, paperOf(fog), fog);
        if (!veilOf.hides) return;
        veilCanvas ??= canvasOf(veilOf.cols, veilOf.rows);
        veilCanvas
          .getContext('2d')
          ?.putImageData(new ImageData(veilOf.data, veilOf.cols, veilOf.rows), 0, 0);
      }
      if (!veilOf.hides || !veilCanvas) return;
      ctx.save();
      // Only over the water: the peaks behind the coast stay.
      ctx.beginPath();
      ctx.moveTo(box.x0 - 100, box.z1 + 100);
      for (let x = box.x0 - 8; x < box.x1 + 16; x += 8)
        ctx.lineTo(x, shore.coastAt(x) - VEIL_NORTH_M);
      ctx.lineTo(box.x1 + 100, box.z1 + 100);
      ctx.closePath();
      ctx.clip();
      ctx.imageSmoothingEnabled = true;
      const { x, z, cols, rows } = veilOf;
      const [w, h] = [cols * OUTER_FOG_CELL_M, rows * OUTER_FOG_CELL_M];
      ctx.drawImage(veilCanvas, x, z, w, h);
      // Farther out nobody has seen anything (over the last cell of the picture, so no line is left between them).
      const last = OUTER_FOG_CELL_M;
      ctx.beginPath();
      ctx.rect(box.x0 - 100, box.z0 - 100, box.x1 - box.x0 + 200, box.z1 - box.z0 + 200);
      ctx.rect(x + last, z - 100, w - 2 * last, h + 100 - last);
      ctx.fillStyle = `rgb(${PARCHMENT.join(' ')})`;
      ctx.fill('evenodd');
      ctx.restore();
    },
    dispose() {
      for (const canvas of [...pictures.map((picture) => picture.canvas), half, veilCanvas]) {
        if (canvas) canvas.width = canvas.height = 0;
      }
      pictures = [];
      half = veilCanvas = null;
    },
  };
}
