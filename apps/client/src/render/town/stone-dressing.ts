/**
 * M6.3 (docs/modules/client-town.md): small props of stone and leaves that need the look of the houses beside
 * them: the planters and the basin of the fountain. They are written into the town kit (its stone layer, its
 * painted leaves, `town-material.ts`) with the building id 0, so they never fade; the anchor, the chain and
 * the lamps of the fountain stay small props (`small-props.ts`), its water is `fountain-water.ts`.
 */
import type { MapProp } from '@ronnage/content-schema';
import { propSize } from '../props';
import type { KitWriter, V2, V3 } from './kit-writer';
import { paint, shade } from './kit-parts';
import { townHash } from './town-models';
import { FLOWER_TINTS, TRIM_STONE } from './town-palette';

/** Water level of the fountain above its foot (m) and the radius of the water as a share of the basin. */
export const FOUNTAIN_WATER_M = 0.64;
export const FOUNTAIN_WATER_SHARE = 0.75;

export const STONE_DRESSED: ReadonlySet<string> = new Set(['planter', 'fountain']);

/** Writes the stone (and the plants) of one small prop standing at height `y`. */
export function dressInStone(w: KitWriter, prop: MapProp, y: number, far: boolean): void {
  w.begin({ id: 0, x: prop.x, y, z: prop.z, rot: prop.rot });
  if (prop.model === 'planter') planter(w, prop, far);
  else if (prop.model === 'fountain') basin(w, prop, far);
}

const UNIT: readonly V2[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];
/** Leaves of a tint among which the shader (`vine`, param 1) sets none that looks like a blossom. */
const LEAFY = [0x7f9a55, 0x93a562] as const;

function planter(w: KitWriter, prop: MapProp, far: boolean): void {
  const { width, depth, height } = propSize(prop);
  const [hw, hd] = [width / 2, depth / 2];
  const r = (salt: number) => townHash(prop, salt);
  const top = height * 0.52;
  const stone = paint('stone', shade(TRIM_STONE, 0.86 + 0.1 * r(1)));
  const rim = paint('plaster', shade(TRIM_STONE, 0.98));
  w.box(-hw * 0.88, hw * 0.88, -0.1, top - 0.08, -hd * 0.88, hd * 0.88, stone, 'rlfk', 0.9);
  w.box(-hw, hw, top - 0.08, top, -hd, hd, rim, 'rltfkb');
  // Flowers of one colour, or a green shrub with paler tips: two in three bloom.
  const bloom = r(2) < 0.66;
  const tint = bloom
    ? (FLOWER_TINTS[Math.floor(r(3) * FLOWER_TINTS.length)] ?? FLOWER_TINTS[0])
    : (LEAFY[Math.floor(r(3) * 2)] ?? LEAFY[0]);
  const leaves = paint('plaster', tint, 'vine', 1);
  const tall = height * (0.42 + 0.16 * r(4));
  const [sx, sz] = [hw * 0.92, hd * 0.92];
  w.detail(() => {
    // Leaning cards all round close the shrub towards every side, crossed ones break its outline.
    w.at(0, top - 0.02, 0, r(5) * 0.5 - 0.25, () => {
      const lean = (a: V3, b: V3, c: V3, d: V3) =>
        w.quad(a, b, c, d, leaves, [0.62, 0.62, 1, 1], UNIT);
      const k = 0.3;
      lean([-sx, 0, sz], [sx, 0, sz], [sx * k, tall, sz * k], [-sx * k, tall, sz * k]);
      lean([sx, 0, -sz], [-sx, 0, -sz], [-sx * k, tall, -sz * k], [sx * k, tall, -sz * k]);
      lean([sx, 0, sz], [sx, 0, -sz], [sx * k, tall, -sz * k], [sx * k, tall, sz * k]);
      lean([-sx, 0, -sz], [-sx, 0, sz], [-sx * k, tall, sz * k], [-sx * k, tall, -sz * k]);
      lean(
        [-sx * 0.8, tall * 0.86, sz * 0.5],
        [sx * 0.8, tall * 0.86, sz * 0.5],
        [sx * 0.8, tall * 1.02, -sz * 0.5],
        [-sx * 0.8, tall * 1.02, -sz * 0.5],
      );
      if (far) return;
      for (let i = 0; i < 3; i++) {
        w.at(0, 0, 0, (i * Math.PI) / 3 + 0.3, () => {
          const h = tall * (1.12 + 0.2 * r(6 + i));
          const x = Math.min(sx, sz) * 0.95;
          lean([-x, 0, 0], [x, 0, 0], [x, h, 0], [-x, h, 0]);
          lean([x, 0, 0], [-x, 0, 0], [-x, h, 0], [x, h, 0]);
        });
      }
    });
  });
}

/** Step, wall with a coping and the wet inside of the round basin. */
function basin(w: KitWriter, prop: MapProp, far: boolean): void {
  const r = propSize(prop).width / 2;
  const segments = far ? 14 : 28;
  const wall = paint('stone', 0xb4ab98);
  const coping = paint('plaster', 0xc9c0ad);
  const wet = paint('stone', 0x6b6a60);
  const step = paint('rubble', 0x9a9383);
  w.revolve(
    [
      [r, -0.1],
      [r, 0.15],
      [r * 0.91, 0.19],
    ],
    segments,
    step,
    { ao: (_, top) => (top ? 1 : 0.7) },
  );
  w.revolve(
    [
      [r * 0.9, 0.17],
      [r * 0.885, 0.64],
    ],
    segments,
    wall,
    { ao: (_, top) => (top ? 0.8 : 0.72) },
  );
  w.revolve(
    [
      [r * 0.885, 0.63],
      [r * 0.94, 0.67],
      [r * 0.94, 0.8],
      [r * 0.9, 0.84],
      [r * 0.82, 0.84],
    ],
    segments,
    coping,
    { ao: (k) => (k === 0 ? 0.55 : 1) },
  );
  // The water keeps the inner edge dark.
  w.revolve(
    [
      [r * 0.82, 0.84],
      [r * 0.775, 0.8],
      [r * FOUNTAIN_WATER_SHARE, 0.3],
    ],
    segments,
    wet,
    { ao: (k) => (k === 0 ? 0.8 : 0.6) },
  );
  // Seen from afar and on `low` the bottom stands for the water (`fountain-water.ts` covers it).
  w.revolve(
    [
      [r * FOUNTAIN_WATER_SHARE, FOUNTAIN_WATER_M - 0.05],
      [0, FOUNTAIN_WATER_M - 0.049],
    ],
    segments,
    paint('plaster', 0x4f7f8c),
  );
}
