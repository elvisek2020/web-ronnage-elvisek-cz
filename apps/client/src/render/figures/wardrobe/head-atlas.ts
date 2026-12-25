/**
 * M6.5: one texture for everything of a person that is not clothing: face, eyes and hair of all bodies and
 * haircuts, drawn on a canvas from the pictures the models already carry. Together with the atlas of the class a
 * person then needs one mesh and one material.
 *
 * Every picture keeps its size. Its cell starts at a multiple of `GRID_PX` and is surrounded by `GUTTER_PX` of the
 * picture repeated (they wrap), so the smaller mipmaps come out as those of the single pictures. A picture is
 * known by its name: the files of the haircuts carry copies of the same two.
 */
import { CanvasTexture, SRGBColorSpace, type Texture } from 'three';

const WIDTH_PX = 1024;
const HEIGHT_PX = 1024;
/** Cells and what is cut out of a picture are multiples of this. */
const GRID_PX = 64;
const GUTTER_PX = GRID_PX / 2;

/** Part of a picture in its own pixels; it may run past the edge (eyes of the sturdy body). */
export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** From a UV of the picture to a UV of the page: `uv * scale + offset`. */
export interface AtlasPlace {
  readonly scale: readonly [number, number];
  readonly offset: readonly [number, number];
}

interface Cell {
  readonly rect: PixelRect;
  readonly place: AtlasPlace;
}

interface Picture {
  readonly source: CanvasImageSource | null;
  readonly width: number;
  readonly height: number;
}

type Canvas = Pick<HTMLCanvasElement, 'getContext'>;
export type MakeCanvas = (width: number, height: number) => Canvas | null;

const domCanvas: MakeCanvas = (width, height) => {
  if (typeof document === 'undefined') return null;
  return Object.assign(document.createElement('canvas'), { width, height });
};

function pictureOf(texture: Texture): Picture | null {
  const image = texture.image as { width?: number; height?: number } | null | undefined;
  const { width = 0, height = 0 } = image ?? {};
  return width > 0 && height > 0 ? { source: image as CanvasImageSource, width, height } : null;
}

/** The pixels a part uses, widened to the grid. Pure. */
export function usedRect(
  uv: { readonly count: number; getX(i: number): number; getY(i: number): number },
  size: { readonly width: number; readonly height: number },
): PixelRect {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < uv.count; i += 1) {
    left = Math.min(left, uv.getX(i) * size.width);
    right = Math.max(right, uv.getX(i) * size.width);
    top = Math.min(top, uv.getY(i) * size.height);
    bottom = Math.max(bottom, uv.getY(i) * size.height);
  }
  const down = (value: number) => Math.floor(value / GRID_PX) * GRID_PX;
  const up = (value: number) => Math.ceil(value / GRID_PX) * GRID_PX;
  const [x, y] = [down(left), down(top)];
  return {
    x,
    y,
    width: Math.max(up(right) - x, GRID_PX),
    height: Math.max(up(bottom) - y, GRID_PX),
  };
}

const holds = (outer: PixelRect, inner: PixelRect): boolean =>
  outer.x <= inner.x &&
  outer.y <= inner.y &&
  outer.x + outer.width >= inner.x + inner.width &&
  outer.y + outer.height >= inner.y + inner.height;

/** Finds free places for rectangles that are multiples of the grid, the highest free one first. Pure. */
export class Shelves {
  private readonly heights: number[];

  constructor(
    width: number,
    private readonly limit: number,
  ) {
    this.heights = new Array<number>(width / GRID_PX).fill(0);
  }

  place(width: number, height: number): { x: number; y: number } | null {
    const columns = width / GRID_PX;
    let best: { column: number; y: number } | null = null;
    for (let column = 0; column + columns <= this.heights.length; column += 1) {
      const y = Math.max(...this.heights.slice(column, column + columns));
      if (y + height <= this.limit && (!best || y < best.y)) best = { column, y };
    }
    if (!best) return null;
    this.heights.fill(best.y + height, best.column, best.column + columns);
    return { x: best.column * GRID_PX, y: best.y };
  }
}

/** One page. The last row of the grid is white: parts without a picture (eyebrows) sample its middle. */
export class HeadPage {
  readonly texture: Texture | null;
  private readonly context: CanvasRenderingContext2D | null;
  private readonly shelves = new Shelves(WIDTH_PX, HEIGHT_PX - GRID_PX);
  private readonly cells = new Map<string, Cell[]>();

  static readonly white: AtlasPlace = {
    scale: [0, 0],
    offset: [0.5, 1 - GUTTER_PX / HEIGHT_PX],
  };

  constructor(makeCanvas: MakeCanvas = domCanvas) {
    const canvas = makeCanvas(WIDTH_PX, HEIGHT_PX);
    this.context = canvas?.getContext('2d') ?? null;
    this.texture = canvas && this.context ? new CanvasTexture(canvas as HTMLCanvasElement) : null;
    if (this.texture && this.context) {
      this.texture.name = 'heads';
      this.texture.colorSpace = SRGBColorSpace;
      this.texture.flipY = false; // glTF UVs, like the pictures it is made of
      this.context.fillStyle = '#ffffff';
      this.context.fillRect(0, 0, WIDTH_PX, HEIGHT_PX);
    }
  }

  /** The place of the pixels `rect` of a picture; null = the page is full. */
  find(texture: Texture, picture: Picture, rect: PixelRect): AtlasPlace | null {
    const name = `${texture.name || texture.uuid}|${picture.width}x${picture.height}`;
    const known = this.cells.get(name) ?? [];
    const found = known.find((cell) => holds(cell.rect, rect));
    if (found) return found.place;
    const at = this.shelves.place(rect.width + GRID_PX, rect.height + GRID_PX);
    if (!at) return null;
    const [x, y] = [at.x + GUTTER_PX, at.y + GUTTER_PX];
    this.draw(picture, rect, x, y);
    const place: AtlasPlace = {
      scale: [picture.width / WIDTH_PX, picture.height / HEIGHT_PX],
      offset: [(x - rect.x) / WIDTH_PX, (y - rect.y) / HEIGHT_PX],
    };
    this.cells.set(name, [...known, { rect, place }]);
    return place;
  }

  /** The picture repeated over the cell and its gutter. */
  private draw({ source, width, height }: Picture, rect: PixelRect, x: number, y: number): void {
    if (!this.context || !this.texture || !source) return;
    this.context.save();
    this.context.beginPath();
    this.context.rect(
      x - GUTTER_PX,
      y - GUTTER_PX,
      rect.width + 2 * GUTTER_PX,
      rect.height + 2 * GUTTER_PX,
    );
    this.context.clip();
    const first = (from: number, size: number) => Math.floor((from - GUTTER_PX) / size) * size;
    for (let u = first(rect.x, width); u < rect.x + rect.width + GUTTER_PX; u += width) {
      for (let v = first(rect.y, height); v < rect.y + rect.height + GUTTER_PX; v += height) {
        this.context.drawImage(source, x + u - rect.x, y + v - rect.y);
      }
    }
    this.context.restore();
    this.texture.needsUpdate = true;
  }
}

/** What a head part looks like in the file: its picture and the UVs that use it. */
export interface PicturedPart {
  readonly map: Texture | null;
  readonly uv: { readonly count: number; getX(i: number): number; getY(i: number): number } | null;
}

/** All heads of a registry. In practice one page; a second one opens when a new picture does not fit. */
export class HeadAtlas {
  private page: HeadPage;

  constructor(private readonly makeCanvas: MakeCanvas = domCanvas) {
    this.page = new HeadPage(makeCanvas);
  }

  /** One page that holds all parts of a person, and the place of each. */
  place(parts: readonly PicturedPart[]): { page: HeadPage; places: AtlasPlace[] } {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const page = this.page;
      const places = parts.map(({ map, uv }) => {
        const picture = map && pictureOf(map);
        if (!picture || !uv) return HeadPage.white;
        return page.find(map, picture, usedRect(uv, picture));
      });
      if (places.every((place) => place !== null)) return { page, places };
      this.page = new HeadPage(this.makeCanvas);
    }
    throw new Error('the pictures of one head do not fit on a page');
  }
}
