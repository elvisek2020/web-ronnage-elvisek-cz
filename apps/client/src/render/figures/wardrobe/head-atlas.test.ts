import { Texture } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { HeadAtlas, Shelves, usedRect, type MakeCanvas, type PixelRect } from './head-atlas';

const uvOf = (...points: [number, number][]) => ({
  count: points.length,
  getX: (i: number) => points[i]![0],
  getY: (i: number) => points[i]![1],
});
const whole = uvOf([0.01, 0.01], [0.99, 0.99]);

function picture(name: string, size: number): Texture {
  const texture = new Texture({ width: size, height: size } as never);
  texture.name = name;
  return texture;
}

/** A canvas that remembers what was drawn where. */
function recorder() {
  const drawImage = vi.fn();
  const rect = vi.fn();
  const context = {
    drawImage,
    rect,
    fillRect: vi.fn(),
    beginPath() {},
    clip() {},
    save() {},
    restore() {},
    setTransform() {},
  };
  const make = vi.fn(() => ({ getContext: () => context }));
  return { drawImage, rect, make: make as unknown as MakeCanvas, pages: make };
}

describe('usedRect', () => {
  it('takes the pixels in use, widened to 64, past the edge as well', () => {
    const size = { width: 256, height: 256 };
    expect(usedRect(uvOf([0.3, 0.5], [0.6, 0.55]), size)).toEqual({
      x: 64,
      y: 128,
      width: 128,
      height: 64,
    });
    // The eyes of the sturdy body run past the right edge.
    expect(usedRect(uvOf([0.12, 0.1], [1.2, 0.9]), size)).toEqual({
      x: 0,
      y: 0,
      width: 320,
      height: 256,
    });
    expect(usedRect(uvOf([0, 0]), size)).toEqual({ x: 0, y: 0, width: 64, height: 64 });
  });
});

describe('Shelves', () => {
  it('never lets two places overlap and says when nothing is free', () => {
    const shelves = new Shelves(1024, 960);
    const placed: PixelRect[] = [];
    for (const [width, height] of [
      [576, 448],
      [256, 192],
      [320, 320],
      [576, 448],
      [256, 256],
      [192, 192],
      [128, 128],
    ] as const) {
      const at = shelves.place(width, height)!;
      expect(at).not.toBeNull();
      expect(at.x + width).toBeLessThanOrEqual(1024);
      expect(at.y + height).toBeLessThanOrEqual(960);
      for (const other of placed) {
        const apart =
          at.x + width <= other.x ||
          other.x + other.width <= at.x ||
          at.y + height <= other.y ||
          other.y + other.height <= at.y;
        expect(apart).toBe(true);
      }
      placed.push({ ...at, width, height });
    }
    expect(shelves.place(1024, 576)).toBeNull();
  });
});

describe('HeadAtlas', () => {
  it('maps a UV to the same pixel of the picture', () => {
    const { make, drawImage, rect } = recorder();
    const atlas = new HeadAtlas(make);
    const { version } = atlas.place([]).page.texture!;
    const face = picture('face', 512);
    const { page, places } = atlas.place([{ map: face, uv: whole }]);
    const [{ scale, offset }] = places as [(typeof places)[0]];
    // The picture itself starts where its first (unshifted) copy was drawn.
    const starts = drawImage.mock.calls.map(([, x, y]) => [x as number, y as number]);
    const [u, v] = [0.25, 0.5];
    const at = [(u * scale[0] + offset[0]) * 2048, (v * scale[1] + offset[1]) * 1024];
    expect(starts).toContainEqual([at[0]! - u * 512, at[1]! - v * 512]);
    // Room all round is filled with the picture repeated: four neighbours at the corner, nine copies in all.
    expect(starts).toHaveLength(9);
    // The page of the relief stays flat where a picture has none, and is as large.
    expect(page.relief?.name).toBe('heads_relief');
    // At a multiple of 32 px the smaller mipmaps stay those of the picture.
    for (const value of at) expect((value - 512 * 0.25) % 32).toBe(0);
    expect(page.texture?.flipY).toBe(false);
    // Nothing is drawn outside of the cell and its gutter.
    expect(rect).toHaveBeenCalledWith(0, 0, 576, 576);
    expect(page.texture!.version).toBeGreaterThan(version);
  });

  it('puts the relief of a picture in the same place on the second page', () => {
    const { make, drawImage } = recorder();
    const atlas = new HeadAtlas(make);
    atlas.place([{ map: picture('face', 512), relief: picture('bumps', 512), uv: whole }]);
    const starts = drawImage.mock.calls.map(([, x, y]) => `${String(x)}:${String(y)}`);
    expect(starts).toHaveLength(18);
    expect(starts.slice(9)).toEqual(starts.slice(0, 9));
  });

  it('draws a picture once, whichever file it came from', () => {
    const { make, drawImage } = recorder();
    const atlas = new HeadAtlas(make);
    const first = atlas.place([{ map: picture('hair', 256), uv: whole }]).places;
    const { version } = atlas.place([]).page.texture!;
    const calls = drawImage.mock.calls.length;
    const part = uvOf([0.3, 0.4], [0.5, 0.6]);
    expect(atlas.place([{ map: picture('hair', 256), uv: part }]).places).toEqual(first);
    expect(drawImage).toHaveBeenCalledTimes(calls);
    expect(atlas.place([]).page.texture!.version).toBe(version);
    // Another size is another picture.
    expect(atlas.place([{ map: picture('hair', 128), uv: whole }]).places).not.toEqual(first);
  });

  it('gives parts without a picture a white pixel', () => {
    const { make } = recorder();
    const [place] = new HeadAtlas(make).place([{ map: null, uv: null }]).places;
    expect(place).toEqual({ scale: [0, 0], offset: [0.5, 1 - 32 / 1024] });
  });

  it('opens a new page for a whole head and keeps the old one', () => {
    const { make, pages } = recorder();
    const atlas = new HeadAtlas(make);
    const first = atlas.place([{ map: picture('a', 512), uv: whole }]).page;
    atlas.place(['x', 'y'].map((name) => ({ map: picture(name, 512), uv: whole })));
    // Two faces, of which the upper two thirds are in use: one page holds both, the first one none.
    const upper = uvOf([0.01, 0.01], [0.99, 0.7]);
    const second = atlas.place([
      { map: picture('b', 512), uv: upper },
      { map: picture('c', 512), uv: upper },
    ]);
    expect(second.page).not.toBe(first);
    // Each page is two canvases: paint and relief.
    expect(pages).toHaveBeenCalledTimes(4);
    expect(() => atlas.place([{ map: picture('d', 2048), uv: whole }])).toThrow(/do not fit/);
  });

  it('works without a canvas (tests, no browser)', () => {
    const { page, places } = new HeadAtlas(() => null).place([
      { map: picture('a', 512), uv: whole },
    ]);
    expect(page.texture).toBeNull();
    expect(places[0]!.scale).toEqual([0.25, 0.5]);
  });
});
