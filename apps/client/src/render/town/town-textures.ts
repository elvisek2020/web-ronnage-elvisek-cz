/**
 * M6.3 town kit (docs/milestones/M6.3.md §6.1, ADR 0053): the layers of the town texture array, made
 * from the shipped house textures (`asset.tex_*`) while loading. A layer holds only the GRAIN of a
 * material: every texel is its colour relative to the mean of the layer (128 = the mean), so the
 * tint of the geometry alone decides the colour, the far mipmaps end exactly at it and one texture
 * serves white, ochre and rose plaster alike. Pure pixel maths; the browser part is `readPixels`.
 */
import {
  DataArrayTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  RepeatWrapping,
  type Texture,
} from 'three';
import { TOWN_LAYERS, type TownLayerName } from './kit-writer';

/** RGBA pixels, row 0 = top of the image. */
export interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray | Uint8Array;
}

/** Shipped textures the layers are cut from. */
export const TOWN_TEXTURE_SOURCES = {
  plaster: 'asset.tex_plaster',
  wood: 'asset.tex_wood_trim',
  tiles: 'asset.tex_roof_tiles',
  trim: 'asset.tex_stone_trim',
  stone: 'asset.tex_stone_wall',
  paving: 'asset.tex_paving',
} as const;
export type TownTextureSource = keyof typeof TOWN_TEXTURE_SOURCES;
export type TownSources = Readonly<Record<TownTextureSource, Pixels>>;

type Rgb = [number, number, number];
type Sampler = (u: number, v: number) => Rgb;

/** Nearest texel of a crop (0–1 of the source, y from the top); u, v wrap. */
function crop(source: Pixels, x0: number, y0: number, x1: number, y1: number): Sampler {
  return (u, v) => {
    const fu = u - Math.floor(u);
    const fv = v - Math.floor(v);
    const x = Math.min(Math.floor((x0 + fu * (x1 - x0)) * source.width), source.width - 1);
    const y = Math.min(Math.floor((y0 + fv * (y1 - y0)) * source.height), source.height - 1);
    const i = (y * source.width + x) * 4;
    return [source.data[i] as number, source.data[i + 1] as number, source.data[i + 2] as number];
  };
}

function hash(x: number, y: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Eight boards per tile, each with its own piece of grain, tone and dark joints. */
function planks(source: Pixels): Sampler {
  const grain = crop(source, 0, 0.02, 1, 0.29);
  const boards = 7;
  return (u, v) => {
    const at = u * boards;
    const board = Math.floor(at);
    const f = at - board;
    const c = grain(v * 0.8 + hash(board, 3), f * 0.55 + hash(board, 7) * 0.45);
    const tone = 0.84 + 0.32 * hash(board, 11);
    const edge = Math.min(f, 1 - f);
    const joint = edge < 0.045 ? 0.38 : edge < 0.09 ? 0.8 : 1;
    // Butt joints with nails.
    const cut = (v + hash(board, 5)) % 1;
    const butt = cut < 0.012 ? 0.45 : 1;
    const nail = Math.abs(cut - 0.03) < 0.008 && Math.abs(edge - 0.25) < 0.05 ? 0.5 : 1;
    const k = tone * joint * butt * nail;
    return [c[0] * k, c[1] * k, c[2] * k];
  };
}

/** Rounded slates in half-lapped courses. */
function slate(): Sampler {
  const columns = 6;
  const courses = 8;
  return (u, v) => {
    const y = v * courses;
    const row = Math.floor(y);
    const fy = y - row; // 0 = upper edge of the visible slate, 1 = its foot
    const x = u * columns + (row % 2) * 0.5;
    const column = Math.floor(x);
    const fx = x - column;
    const cell = ((column % columns) + columns) % columns;
    // The foot is rounded: beyond the curve the course below shows, in shadow.
    const round = 1 - 0.32 * (2 * fx - 1) ** 2;
    const tone = 0.78 + 0.44 * hash(cell + 17, row);
    if (fy > round) {
      const under = 0.5 + 0.12 * hash(cell, row + 31);
      return [150 * under, 150 * under, 155 * under];
    }
    const edge = Math.min(fx, 1 - fx);
    const joint = edge < 0.035 ? 0.55 : 1;
    const lip = fy > round - 0.1 ? 1.18 : 1;
    const shadow = 0.72 + 0.28 * Math.min(1, fy / 0.35);
    const speck = 0.93 + 0.14 * hash(Math.floor(u * 170), Math.floor(v * 170));
    const k = tone * joint * lip * shadow * speck;
    const warm = hash(cell + 5, row + 3) < 0.16 ? 1.08 : 1;
    return [150 * k * warm, 150 * k, 154 * k];
  };
}

interface LayerRecipe {
  readonly sample: (sources: TownSources) => Sampler;
  /** Share of the source's own hue kept (0 = grey grain). */
  readonly chroma: number;
  readonly contrast: number;
}

const RECIPES: Readonly<Record<TownLayerName, LayerRecipe>> = {
  plaster: { sample: (s) => crop(s.plaster, 0, 0, 1, 1), chroma: 0.6, contrast: 1.35 },
  // The dark oak band of the trim sheet, stretched over the whole height.
  beam: { sample: (s) => crop(s.wood, 0, 0.325, 1, 0.61), chroma: 0.55, contrast: 1.5 },
  planks: { sample: (s) => planks(s.wood), chroma: 0.45, contrast: 1.05 },
  // Little chroma: a hint of the moss, not its neon green.
  tiles: { sample: (s) => crop(s.tiles, 0, 0, 1, 1), chroma: 0.3, contrast: 1.25 },
  slate: { sample: () => slate(), chroma: 0.8, contrast: 1 },
  stone: { sample: (s) => crop(s.stone, 0, 0, 1, 1), chroma: 0.7, contrast: 1.3 },
  // Four courses of the trim sheet, stacked twice.
  brick: {
    sample: (s) => {
      const c = crop(s.trim, 0, 0.6, 1, 0.995);
      return (u, v) => c(u, v * 2);
    },
    chroma: 0.6,
    contrast: 1.15,
  },
  rubble: { sample: (s) => crop(s.paving, 0, 0, 1, 1), chroma: 0.45, contrast: 1.1 },
};

const luma = (c: Rgb): number => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];

/** Bytes of the whole array at `size` px. */
export const townLayerBytes = (size: number): number => size * size * 4 * TOWN_LAYERS.length;

/**
 * Writes one layer (RGBA, bottom row first, as WebGL wants it) into the data of the whole array.
 * One layer is about 30 ms of work at 512 px, so the town layer makes one per frame.
 */
export function writeTownLayer(
  out: Uint8Array,
  name: TownLayerName,
  sources: TownSources,
  size: number,
): void {
  const { sample, chroma, contrast } = RECIPES[name];
  const at = sample(sources);
  const count = size * size;
  const layer = new Float32Array(count * 3);
  const mean: Rgb = [0, 0, 0];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = ((size - 1 - y) * size + x) * 3;
      // Four taps: half the source resolution must not shimmer.
      for (let k = 0; k < 4; k++) {
        const c = at((x + 0.25 + 0.5 * (k & 1)) / size, (y + 0.25 + 0.5 * (k >> 1)) / size);
        for (let ch = 0; ch < 3; ch++) {
          const value = (c[ch] as number) / 4;
          layer[i + ch] = (layer[i + ch] as number) + value;
          mean[ch] = (mean[ch] as number) + value;
        }
      }
    }
  }
  for (let ch = 0; ch < 3; ch++) mean[ch] = Math.max((mean[ch] as number) / count, 1);
  const grey = luma(mean);
  const offset = TOWN_LAYERS.indexOf(name) * count * 4;
  for (let i = 0; i < count; i++) {
    const c: Rgb = [layer[i * 3] as number, layer[i * 3 + 1] as number, layer[i * 3 + 2] as number];
    const light = luma(c) / grey;
    for (let ch = 0; ch < 3; ch++) {
      const relative = light + ((c[ch] as number) / (mean[ch] as number) - light) * chroma;
      out[offset + i * 4 + ch] = Math.min(
        255,
        Math.max(0, Math.round(128 * (1 + (relative - 1) * contrast))),
      );
    }
    out[offset + i * 4 + 3] = 255;
  }
}

export function townArrayTexture(
  data: Uint8Array<ArrayBuffer>,
  size: number,
  anisotropy: number,
): DataArrayTexture {
  const texture = new DataArrayTexture(data, size, size, TOWN_LAYERS.length);
  texture.name = 'town:layers';
  texture.format = RGBAFormat;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

/** Pixels of a loaded texture; null without a canvas (tests) or when the image is not readable. */
export function readPixels(texture: Texture): Pixels | null {
  const image = texture.image as (CanvasImageSource & { width: number; height: number }) | null;
  if (!image || typeof document === 'undefined' || !(image.width > 0)) return null;
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  try {
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  } catch {
    return null;
  }
}
