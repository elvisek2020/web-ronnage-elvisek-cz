import { existsSync, readFileSync } from 'node:fs';
import type { ZoneScene } from '@ronnage/content-schema';
import { CRATER, VOLCANO_LOOK } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { syntheticWorldScene } from './atlas-fixture';
import { volcanoPaintOf, type Pixel } from './volcano-paint';

const BUNDLE_URL = new URL('../../../../../content/dist/content.bundle.json', import.meta.url);
const even = () => 0.5;
const PALE: Pixel = [170, 160, 150];
/** Point `r` metres from the middle, `deg` degrees from the back. */
const at = (deg: number, r: number): [number, number] => {
  const angle = Math.atan2(-CRATER.gap.z, -CRATER.gap.x) + (deg * Math.PI) / 180;
  return [CRATER.x + Math.cos(angle) * r, CRATER.z + Math.sin(angle) * r];
};
const light = ([r, g, b]: Pixel) => 0.3 * r + 0.6 * g + 0.1 * b;

describe('the volcano on the map', () => {
  it('is only where the map has that crater', () => {
    expect(volcanoPaintOf(syntheticWorldScene(), () => true, even)).toBeNull();
  });
});

describe.skipIf(!existsSync(BUNDLE_URL))('on the real map', () => {
  const load = () => {
    const { maps } = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as {
      maps: Record<string, ZoneScene>;
    };
    const paint = volcanoPaintOf(maps['map.greenhollow'] as ZoneScene, () => true, even);
    if (!paint) throw new Error('no volcano');
    return paint;
  };
  const ground = (deg: number, r: number, h = 45, shade = 1): Pixel => {
    const pixel: Pixel = [...PALE];
    load().ground(pixel, ...at(deg, r), h, shade);
    return pixel;
  };

  it('is a dark mountain with a lit and a shaded side, open where the way leads in', () => {
    expect(light(ground(80, 60))).toBeLessThan(0.65 * light(PALE));
    expect(light(ground(80, 60, 45, 1.2))).toBeGreaterThan(1.3 * light(ground(80, 60, 45, 0.8)));
    expect(ground(180, 60)).toEqual(PALE);
    expect(ground(80, VOLCANO_LOOK.reach + 2)).toEqual(PALE);
  });

  it('glows in its heart and smokes to the east, beside the name of the place', () => {
    const [r, , b] = ground(VOLCANO_LOOK.heart.deg, 45);
    expect(r - b).toBeGreaterThan(120);
    const smoke: Pixel = [60, 55, 55];
    load().plume(smoke, 958, 919);
    expect(light(smoke)).toBeGreaterThan(110);
    const name: Pixel = [60, 55, 55];
    load().plume(name, CRATER.x, CRATER.z);
    expect(name).toEqual([60, 55, 55]);
  });
});
