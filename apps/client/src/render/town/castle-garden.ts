/**
 * H1 (docs/modules/client-castle.md „Zahrada“): the garden of the castle in the sun of the ward: twelve little beds on the slope, a
 * sundial between them, hives, a bench and tools along the southern wall, roses on it. Its low wall is a prop of the map (tools/map-gen castle.ts).
 * Whatever stops a foot stands on the cells the plan closed (`garden_…` of `CASTLE_WARD_SOLIDS`); in the open lies only what one may tread on.
 */
import { CASTLE, CASTLE_GARDEN, CASTLE_WARD_SOLIDS } from '@ronnage/shared';
import { Color } from 'three';
import { chance, dressed, trim, type CastleBuilder } from './castle-builder';
import { barrel, bench, darkWood, iron, logs } from './castle-pieces';
import { bays, paint } from './kit-parts';
import type { KitWriter, V2, V3 } from './kit-writer';
import { WOOD_GREY } from './town-palette';

const { x: CX, z: CZ, court: COURT } = CASTLE;
const hay = paint('plaster', 0xc9a753, 'cloth', 0);
const hayDark = paint('plaster', 0xa5853f, 'cloth', 0);
const dark = paint('plaster', 0x2a231d);
const weathered = paint('beam', WOOD_GREY);
const edge = paint('beam', 0x7a6348);

const BLOSSOMS = [0xb5474f, 0xd9a0ae, 0xe6c86a, 0xe9e4d6, 0x8f74b0, 0xc9693a] as const;
const UPRIGHT: readonly V2[] = [
  [0.1, 0.02],
  [0.9, 0.02],
  [0.9, 0.95],
  [0.1, 0.95],
];

/** Beds in world metres: six to the west and six to the east of the sundial, a path between the two rows. */
const BED_X = [937.1, 940.9, 944.7, 955.5, 959.3, 963.1] as const;
const BED_Z = [
  [590.1, 592.4],
  [594.6, 596.6],
] as const;
const BED_WIDE_M = 2.8;
const BEDS = BED_X.flatMap((x0) =>
  BED_Z.map(([z0, z1]) => ({ x0: x0 - CX, x1: x0 + BED_WIDE_M - CX, z0: z0 - CZ, z1: z1 - CZ })),
);
/** Kitchen herbs and cabbages grow in these, flowers in the others; the spoon of the raven sticks in the first (`castle_spoon`). */
const HERBS: ReadonlySet<number> = new Set([3, 6]);

/** Middle of a closed place of the plan, round the middle of the court. */
function placeOf(id: string): { readonly x: number; readonly z: number } {
  const solid = CASTLE_WARD_SOLIDS.find((one) => one.id === id)!;
  return { x: (solid.x0 + solid.x1) / 2 - CX, z: (solid.z0 + solid.z1) / 2 - CZ };
}

/** Plants in crossed cards; `blossom` null = leaves only. */
function plant(
  w: KitWriter,
  [x, y, z]: readonly [number, number, number],
  size: number,
  blossom: number | null,
  seed: number,
): void {
  const p = paint('plaster', blossom ?? 0x6f8f43, 'vine', 1);
  w.at(x, y, z, chance(seed) * 3, () => {
    for (let i = 0; i < 2; i++)
      for (const side of [0, Math.PI])
        w.at(0, 0, 0, (i * Math.PI) / 2 + side, () =>
          w.poly(
            [
              [-size * 0.62, 0, 0],
              [size * 0.62, 0, 0],
              [size * 0.62, size, 0],
              [-size * 0.62, size, 0],
            ],
            p,
            [0.6, 0.6, 1, 1],
            UPRIGHT,
          ),
        );
  });
}

export function castleGarden(b: CastleBuilder, landAt: (x: number, z: number) => number): void {
  const { w } = b;
  const floor = (x: number, z: number) => landAt(CX + x, CZ + z) - COURT;
  BEDS.forEach(({ x0, x1, z0, z1 }, k) => {
    // It lies on the slope like the ground around, so its boards are a low edge on all sides: one steps over them.
    const at = (x: number, z: number, up: number): V3 => {
      const [u, v] = [(x - x0) / (x1 - x0), (z - z0) / (z1 - z0)];
      const north = floor(x0, z0) * (1 - u) + floor(x1, z0) * u;
      return [x, north * (1 - v) + (floor(x0, z1) * (1 - u) + floor(x1, z1) * u) * v + up, z];
    };
    b.free(w, () => {
      const [rim, wide] = [0.17, 0.09];
      const [a, c, e, g] = [x0 + wide, x1 - wide, z0 + wide, z1 - wide];
      const outer = [[x0, z1], [x1, z1], [x1, z0], [x0, z0]] as const; // prettier-ignore
      const inner = [[a, g], [c, g], [c, e], [a, e]] as const; // prettier-ignore
      outer.forEach(([ax, az], i) => {
        const [bx, bz] = outer[(i + 1) % 4]!;
        const [[px, pz], [qx, qz]] = [inner[i]!, inner[(i + 1) % 4]!];
        w.quad(at(ax, az, -0.5), at(bx, bz, -0.5), at(bx, bz, rim), at(ax, az, rim), edge);
        w.quad(at(ax, az, rim), at(bx, bz, rim), at(qx, qz, rim), at(px, pz, rim), edge);
        w.quad(at(qx, qz, 0), at(px, pz, 0), at(px, pz, rim), at(qx, qz, rim), edge);
      });
      // Low leaves in the colour of what blooms over them: all one sees of the flowers from afar.
      const herbs = HERBS.has(k);
      const bloom = herbs ? 0x6f8f43 : BLOSSOMS[(k * 5) % BLOSSOMS.length]!;
      const low = paint(
        'plaster',
        new Color(0x3d4a26).lerp(new Color(bloom), 0.4).getHex(),
        'cloth',
        0,
      );
      w.quad(at(a, g, 0.1), at(c, g, 0.1), at(c, e, 0.1), at(a, e, 0.1), low);
      w.detail(() => {
        const [rows, columns] = [4, 5];
        for (let r = 0; r < rows; r++)
          for (let i = 0; i < columns; i++) {
            const seed = k * 97 + r * 13 + i;
            const x = x0 + 0.35 + ((x1 - x0 - 0.7) * (i + 0.3 * chance(seed, 2))) / (columns - 1);
            const z = z0 + 0.35 + ((z1 - z0 - 0.7) * r) / (rows - 1);
            const blossom = herbs ? null : BLOSSOMS[(k * 5 + (r >> 1)) % BLOSSOMS.length]!;
            const size = (herbs ? 0.34 : 0.46) + 0.16 * chance(seed, 4);
            plant(w, at(x, z, 0.08), size, blossom, seed);
          }
      });
    });
  });

  const at = (id: string, draw: (w: KitWriter) => void) => {
    const { x, z } = placeOf(id);
    b.free(w, () => w.at(x, floor(x, z), z, 0, () => draw(w)));
  };
  at('garden_sundial', sundial);
  at('garden_hives', () => {
    w.box(-2.3, 2.3, 0.3, 0.38, -0.36, 0.36, weathered, 'rltbfk');
    for (const x of [-2, 0, 2]) w.box(x - 0.07, x + 0.07, -0.6, 0.3, -0.3, 0.3, weathered, 'rlfk');
    for (const x of [-1.6, -0.55, 0.55, 1.6]) hive(w, x, 0.38, Math.PI + chance(x) - 0.5);
  });
  // Its back to the wall: one looks over the beds at the castle.
  at('garden_bench', () =>
    w.at(0, 0, 0, Math.PI, () => {
      bench(w, 1.25, 0.22, 0.46);
      w.box(-1.25, 1.25, 0.7, 0.95, -0.24, -0.19, paint('beam', 0x6f5237), 'rltbfk');
      for (const x of [-1.12, 1.12])
        w.box(x - 0.04, x + 0.04, 0.4, 1, -0.26, -0.18, darkWood, 'rltfk');
    }),
  );
  at('garden_tools', () => {
    barrel(w, -0.95, 0, 0.36, 0.86, true);
    w.strut(-0.1, 0, -0.34, 1.7, 0.05, 0.1, 0.05, darkWood, true);
    w.box(-0.48, -0.2, 1.62, 1.68, 0.08, 0.14, iron, 'rltbfk');
    w.at(0.85, 0, 0, Math.PI, () => logs(w, 0.6, 0.3, 3));
  });

  // Roses on trellises before the southern wall, low enough to look over.
  const south = CASTLE_GARDEN.z1 - CZ - 0.12;
  [945.4, 948.4, 954.7, 962.2, 965].forEach((x, k) =>
    b.free(w, () => {
      const middle = x - CX;
      w.at(middle, floor(middle, south), south, Math.PI, () =>
        roses(w, k % 2 ? 0xe6d3c4 : 0xb23c4a),
      );
    }),
  );
}

/** Two metres of climbing roses. */
function roses(w: KitWriter, blossom: number): void {
  for (const s of bays(0.95, 3)) w.box(s - 0.03, s + 0.03, 0, 1.25, -0.03, 0.03, darkWood, 'rltfk');
  for (const up of [0.45, 0.9]) w.box(-1, 1, up, up + 0.05, 0.02, 0.05, darkWood, 'tbfk');
  const rose = paint('plaster', blossom, 'vine', 1);
  w.detail(() => {
    for (const [z, side] of [
      [0.1, 0],
      [-0.1, Math.PI],
    ] as const)
      w.at(0, 0, z, side, () =>
        w.poly(
          [
            [-1.1, 0, 0],
            [1.1, 0, 0],
            [1.1, 1.45, 0],
            [-1.1, 1.45, 0],
          ],
          rose,
          1,
          [
            [0.12, 0],
            [0.88, 0],
            [0.88, 0.85],
            [0.12, 0.85],
          ],
        ),
      );
  });
}

/** A sundial on a round pillar with a step; its brass casts the shadow northwards, nobody checks the hour. */
function sundial(w: KitWriter): void {
  const brass = paint('plaster', 0xb08d3e, 'metal');
  w.box(-0.48, 0.48, -0.4, 0.14, -0.48, 0.48, dressed, 'rltfk');
  w.revolve(
    [
      [0.24, 0.14],
      [0.17, 0.26],
      [0.15, 0.72],
      [0.25, 0.86],
    ],
    10,
    dressed,
  );
  w.revolve(
    [
      [0.38, 0.84],
      [0.38, 0.94],
      [0, 0.941],
    ],
    14,
    trim,
  );
  w.detail(() => {
    w.revolve(
      [
        [0.3, 0.94],
        [0.3, 0.955],
        [0, 0.956],
      ],
      14,
      brass,
    );
    for (const side of [0.012, -0.012])
      w.at(side, 0.95, 0, Math.PI / 2, () => {
        const corners = [
          [-0.2, 0, 0],
          [0.2, 0, 0],
          [0.2, 0.26, 0],
        ] as const;
        w.poly(side > 0 ? [...corners] : [...corners].reverse(), brass);
      });
  });
}

/** A skep of straw. */
function hive(w: KitWriter, x: number, y: number, turn: number): void {
  w.at(x, y, 0, turn, () => {
    w.revolve(
      [
        [0.27, 0],
        [0.31, 0.16],
        [0.29, 0.34],
        [0.2, 0.5],
        [0.06, 0.58],
        [0, 0.6],
      ],
      10,
      (k) => (k % 2 ? hay : hayDark),
    );
    w.detail(() => w.panel(-0.06, 0.06, 0.02, 0.11, 0.305, dark));
  });
}
