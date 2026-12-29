/**
 * H1 (docs/modules/client-castle.md): what stands outside the walls: stables, smithy, dovecote, the spring and the bread catapult of the ward, and their
 * garden (./castle-garden). Nobody goes in, so they are outer walls and what one sees through a gate. Every piece stays on the cells the
 * plan closed (`CASTLE_WARD_SOLIDS`).
 */
import { CASTLE, CASTLE_WARD_SOLIDS } from '@ronnage/shared';
import {
  boards,
  castleRoof,
  castleWindow,
  chance,
  dressed,
  lime,
  oak,
  rubble,
  SHINGLES,
  SLATE,
  stone,
  trim,
  type CastleBuilder,
} from './castle-builder';
import { castleGarden } from './castle-garden';
import { castleHook } from './castle-hooks';
import { iron } from './castle-pieces';
import { cutRound, cutSolid } from './cutaway';
import { ivy } from './ivy';
import { chimney, finial, paint, quoins, shade } from './kit-parts';
import type { KitWriter, V3 } from './kit-writer';
import { TRIM_STONE, WOOD_GREY } from './town-palette';
import { TOWN_CUT_M } from './types';

const { x: CX, z: CZ, court: COURT } = CASTLE;
const hay = paint('plaster', 0xc9a753, 'cloth', 0);
const hayDark = paint('plaster', 0xa5853f, 'cloth', 0);
const dark = paint('plaster', 0x2a231d);
const weathered = paint('beam', WOOD_GREY);

/** A house in its own frame: half its size, how deep its foot goes. */
interface House {
  readonly hx: number;
  readonly hz: number;
  readonly deep: number;
}

/** A heap of hay on y. */
function heap(w: KitWriter, x: number, y: number, z: number, r: number, high: number): void {
  w.at(x, y, z, chance(x, z) * 6, () =>
    w.revolve(
      [
        [r, 0],
        [r * 0.86, high * 0.42],
        [r * 0.45, high * 0.85],
        [0, high],
      ],
      9,
      hay,
      {
        facets: true,
        ao: (k, top) => (k === 0 && !top ? 0.6 : 1),
      },
    ),
  );
}

/** Long and low, open to the south: five stalls behind half doors, hay in the loft. */
function stables(w: KitWriter, { hx, hz, deep }: House): number {
  const high = 2.9;
  const back = -hz + 0.5;
  w.box(-hx, hx, deep, high, -hz, back, stone, 'rlfk');
  for (const s of [-1, 1])
    w.box(
      s * hx - (s > 0 ? 0.5 : 0),
      s * hx + (s > 0 ? 0 : 0.5),
      deep,
      high,
      -hz,
      hz,
      stone,
      'rlf',
    );
  for (const s of [-1, 1] as const) w.at(0, 0, hz, 0, () => quoins(w, hx, s, 0.2, high));
  // Back in the dark: straw on the ground, a rack on the wall.
  w.quad(
    [-hx, 0.03, hz],
    [hx, 0.03, hz],
    [hx, 0.03, back],
    [-hx, 0.03, back],
    hayDark,
    [0.8, 0.8, 0.35, 0.35],
  );
  w.panel(-hx + 0.5, hx - 0.5, 0, high, back + 0.02, paint('planks', 0x6d553d), 0.5, 0.3);
  const stalls = 5;
  const wide = (2 * hx - 1) / stalls;
  for (let i = 0; i <= stalls; i++) {
    const x = -hx + 0.5 + wide * i;
    if (i > 0 && i < stalls) {
      w.box(x - 0.13, x + 0.13, deep, high, hz - 0.3, hz - 0.04, oak, 'rlfk');
      w.box(x - 0.05, x + 0.05, 0, 1.5, back, hz - 0.3, paint('planks', 0x7a6148), 'rlt', 0.7);
      for (const s of [-1, 1])
        w.strut(x + s * 0.1, high - 0.9, x + s * 0.75, high - 0.1, 0.12, hz - 0.2, 0.1, oak, true);
    }
    if (i === stalls) continue;
    const middle = x + wide / 2;
    if (i === 3) {
      // One stall is the hay's: it swells out over a board.
      heap(w, middle - 0.3, 0, hz - 1.4, 1.35, 1.9);
      heap(w, middle + 0.75, 0, hz - 0.95, 0.75, 0.95);
      w.box(
        middle - wide / 2 + 0.14,
        middle + wide / 2 - 0.14,
        0,
        0.5,
        hz - 0.22,
        hz - 0.12,
        boards,
        'rltfk',
      );
      continue;
    }
    // Half doors, one ajar on its last hinge.
    const tilt = i === 1 ? 0.05 : 0;
    w.at(middle, 0, hz - 0.17, tilt, () => {
      const half = wide / 2 - 0.16;
      w.box(
        -half,
        half,
        0.1 + tilt,
        1.35,
        -0.04,
        0.04,
        paint('planks', shade(0x76573c, 0.9 + 0.2 * chance(i))),
        'rltfk',
      );
      w.detail(() => {
        for (const y of [0.3, 1.12])
          w.box(-half + 0.05, half - 0.05, y, y + 0.11, 0.04, 0.08, oak, 'rltbf');
        w.strut(-half + 0.1, 0.38, half - 0.1, 1.14, 0.1, 0.04, 0.035, oak);
      });
    });
    w.box(
      middle - wide * 0.36,
      middle + wide * 0.36,
      1.35,
      1.85,
      back + 0.03,
      back + 0.45,
      hay,
      'rltf',
      0.6,
    );
  }
  w.box(-hx, hx, high - 0.3, high, hz - 0.34, hz, oak, 'fbk');
  w.at(0, 0, 0, 0, () => {
    castleRoof(
      w,
      { half: hx, span: hz + 0.15, y: high, rise: 2.7, hip: [0, 0.35] },
      boards,
      SHINGLES,
    );
    w.quad(
      [-hx, high, hz],
      [hx, high, hz],
      [hx, high, -hz],
      [-hx, high, -hz],
      paint('planks', 0x54402e),
      0.25,
    );
    // Loft door with a beam and a rope.
    w.at(-hx - 0.02, 0, 0, -Math.PI / 2, () => {
      w.panel(-0.55, 0.55, high + 0.25, high + 1.5, 0.03, dark);
      w.box(-0.07, 0.07, high + 1.6, high + 1.75, 0, 0.9, oak, 'rltbf');
      w.box(-0.015, 0.015, high + 0.2, high + 1.6, 0.78, 0.81, paint('beam', 0xb8a378), 'rlfk');
    });
  });
  return high + 2.7;
}

/** Cold for thirty years: a stout chimney, closed shutters, the anvil under the eaves. */
function smithy(w: KitWriter, { hx, hz, deep }: House): number {
  const high = 3;
  const front = hz - 1.5;
  w.box(-hx, hx, deep, high, -hz, front, stone, 'rlfk');
  w.box(-hx, hx, deep, 0.12, front, hz, rubble, 'rltf');
  w.at(0, 0, front, 0, () => {
    for (const s of [-1, 1] as const) quoins(w, hx, s, 0.2, high);
    w.panel(-0.9, 0.7, 0.12, 2.3, 0.02, paint('planks', 0x5f4a36), 0.8);
    w.box(-1.1, 0.9, 2.3, 2.6, 0, 0.12, trim, 'rltbf');
    w.box(-1.02, 0.82, 0.95, 1.1, 0.03, 0.1, iron, 'rltbf');
    castleWindow(w, 2.4, { at: 0, sill: 1, width: 0.9, high: 1.1, light: 0.95 }, 0.95);
    for (const s of [-1, 1])
      w.box(
        2.4 + s * 0.72 - 0.25,
        2.4 + s * 0.72 + 0.25,
        1,
        2.1,
        0.02,
        0.08,
        paint('planks', 0x5e6a52),
        'rltf',
      );
  });
  for (const x of [-hx + 0.2, -0.1, hx - 0.2])
    w.box(x - 0.13, x + 0.13, 0.1, 2.75, hz - 0.35, hz - 0.09, oak, 'rlfk');
  w.box(-hx, hx, 2.7, 2.95, hz - 0.36, hz - 0.08, oak, 'tbfk');
  // Anvil on its block, a trough, a few bars of iron nobody fetched.
  w.at(-2.4, 0.12, hz - 0.85, 0.3, () => {
    w.revolve(
      [
        [0.3, 0],
        [0.27, 0.55],
        [0, 0.551],
      ],
      8,
      paint('beam', 0x5b4631),
    );
    w.box(-0.12, 0.12, 0.55, 0.68, -0.1, 0.1, iron, 'rlfk');
    w.box(-0.34, 0.24, 0.68, 0.86, -0.11, 0.11, iron, 'rltbfk');
  });
  w.box(1.3, 2.7, 0.12, 0.62, hz - 0.95, hz - 0.45, rubble, 'rltfk');
  w.quad(
    [1.4, 0.63, hz - 0.53],
    [2.6, 0.63, hz - 0.53],
    [2.6, 0.63, hz - 0.87],
    [1.4, 0.63, hz - 0.87],
    paint('plaster', 0x5b7a80, 'metal'),
  );
  castleRoof(w, { half: hx, span: hz, y: high, rise: 2.9, hip: [0.4, 0.4] }, stone);
  chimney(w, -2.2, -0.8, high + 1, high + 4.4, (salt) => (salt === 32 ? 1 : 0.4));
  return high + 3;
}

/** A round tower on three metres of ground, full of holes and doves. */
function dovecote(w: KitWriter, { hx, deep }: House): number {
  const r = hx - 0.08;
  const high = 4.6;
  w.revolve(
    [
      [r + 0.06, deep],
      [r, 0.8],
      [r * 0.93, high],
    ],
    16,
    (k) => (k === 0 ? rubble : lime),
    {
      ao: (k, top) => (k === 1 && top ? 0.75 : 1),
    },
  );
  cutRound(w, r, 16);
  w.detail(() => {
    w.revolve(
      [
        [r * 0.95, 2.65],
        [r + 0.22, 2.7],
        [r + 0.22, 2.78],
        [r * 0.95, 2.82],
      ],
      16,
      trim,
    );
    for (let row = 0; row < 3; row++)
      for (let i = 0; i < 12; i++) {
        if (chance(row, i) < 0.12) continue;
        const a = ((i + (row % 2) * 0.5) / 12) * Math.PI * 2;
        const at = r * (0.985 - 0.012 * row);
        w.at(Math.sin(a) * at, 2.98 + row * 0.5, Math.cos(a) * at, a, () => {
          w.panel(-0.1, 0.1, 0, 0.24, 0.03, dark);
          w.box(-0.14, 0.14, -0.04, 0, 0, 0.13, trim, 'rltbf');
        });
      }
    for (const [a, y, z] of [
      [0.3, 2.78, 0.12],
      [1.35, 2.78, 0.1],
      [5.4, 2.78, 0.12],
      [3.9, 2.78, 0.1],
    ] as const)
      w.at(Math.sin(a) * (r + z), y, Math.cos(a) * (r + z), a + 1.2, () => dove(w));
    w.at(0, 0, r - 0.02, 0, () => {
      w.panel(-0.42, 0.42, 0.05, 1.75, 0.05, paint('planks', 0x6a543c), 0.85);
      w.box(-0.56, 0.56, 1.75, 1.92, 0, 0.13, trim, 'rltbf');
    });
  });
  w.revolve(
    [
      [r + 0.42, high - 0.12],
      [r * 0.7, high + 0.75],
      [0.42, high + 2],
    ],
    16,
    paint('slate', SHINGLES.tint),
  );
  w.revolve(
    [
      [r * 0.8, high - 0.2],
      [r + 0.42, high - 0.12],
    ],
    16,
    boards,
    { ao: () => 0.4 },
  );
  w.revolve(
    [
      [0.36, high + 1.9],
      [0.36, high + 2.45],
    ],
    8,
    weathered,
    { facets: true },
  );
  w.revolve(
    [
      [0.62, high + 2.4],
      [0, high + 3.2],
    ],
    8,
    paint('slate', SHINGLES.tint),
  );
  finial(w, 0, high + 3.1, 0, 0.7);
  return high + 3;
}

/** White, asleep, no larger than a fist. */
function dove(w: KitWriter): void {
  const white = paint('plaster', 0xe9e6de);
  w.revolve(
    [
      [0.02, 0],
      [0.075, 0.05],
      [0.06, 0.11],
      [0, 0.15],
    ],
    6,
    white,
  );
  w.box(-0.13, -0.04, 0.05, 0.08, -0.03, 0.03, paint('plaster', 0xcfd0d2), 'rltfk');
  w.revolve(
    [
      [0, 0.11],
      [0.035, 0.15],
      [0, 0.19],
    ],
    5,
    white,
  );
}

/** A trough of old stone under a spout; the water runs, nobody turned it off. */
function spring(w: KitWriter, { hx, hz, deep }: House): number {
  const water = paint('plaster', 0x6f9aa6, 'metal');
  w.box(-hx, hx, deep, 0.62, -hz, -hz + 0.3, rubble, 'rltfk');
  w.box(-hx, hx, deep, 0.62, hz - 0.3, hz, rubble, 'rltfk');
  for (const s of [-1, 1])
    w.box(
      s > 0 ? hx - 0.3 : -hx,
      s > 0 ? hx : -hx + 0.3,
      deep,
      0.62,
      -hz + 0.3,
      hz - 0.3,
      rubble,
      'rlt',
    );
  w.detail(() => {
    for (const s of [-1, 1])
      w.box(
        -hx - 0.06,
        hx + 0.06,
        0.62,
        0.72,
        s * (hz - 0.15) - 0.21,
        s * (hz - 0.15) + 0.21,
        trim,
        'rltbfk',
      );
  });
  w.quad(
    [-hx + 0.3, 0.5, hz - 0.3],
    [hx - 0.3, 0.5, hz - 0.3],
    [hx - 0.3, 0.5, -hz + 0.3],
    [-hx + 0.3, 0.5, -hz + 0.3],
    water,
  );
  // The spout with its little roof at the back.
  w.box(-0.4, 0.4, 0.6, 2, -hz - 0.02, -hz + 0.42, dressed, 'rlfk');
  w.box(-0.52, 0.52, 2, 2.14, -hz - 0.1, -hz + 0.56, trim, 'rltbfk');
  w.poly(
    [
      [-0.5, 2.14, -hz + 0.5],
      [0.5, 2.14, -hz + 0.5],
      [0, 2.6, -hz + 0.5],
    ],
    dressed,
  );
  w.quad(
    [0.5, 2.14, -hz + 0.5],
    [0.5, 2.14, -hz - 0.1],
    [0, 2.6, -hz - 0.1],
    [0, 2.6, -hz + 0.5],
    paint('slate', SLATE.tint),
  );
  w.quad(
    [-0.5, 2.14, -hz - 0.1],
    [-0.5, 2.14, -hz + 0.5],
    [0, 2.6, -hz + 0.5],
    [0, 2.6, -hz - 0.1],
    paint('slate', SLATE.tint),
  );
  w.box(-0.05, 0.05, 1.25, 1.35, -hz + 0.4, -hz + 0.72, iron, 'rltbf');
  w.quad(
    [-0.04, 0.5, -hz + 0.82],
    [0.04, 0.5, -hz + 0.82],
    [0.04, 1.3, -hz + 0.7],
    [-0.04, 1.3, -hz + 0.7],
    water,
  );
  return 2.4;
}

/**
 * Grandfather's bread catapult: frame, arm with a peel at its end like a baker's, a box of stones for the weight. Rope, wheel and
 * fork are missing, the grass has the rest.
 */
function catapult(w: KitWriter, { hx, hz, deep }: House): number {
  for (const s of [-1, 1]) {
    const z = s * (hz - 0.75);
    w.box(-hx + 0.25, hx - 0.25, deep, 0.42, z - 0.17, z + 0.17, weathered, 'rltfk');
    // A trestle on each side carries the axle.
    w.at(0, 0, z - 0.12, 0, () => {
      w.strut(-1.7, 0.42, 0.1, 3.3, 0.24, 0, 0.24, weathered, true);
      w.strut(1.7, 0.42, -0.1, 3.3, 0.24, 0, 0.24, weathered, true);
      w.strut(-1, 1.5, 1, 1.5, 0.18, 0.02, 0.2, weathered, true);
    });
    w.at(0, 0, z + 0.12, Math.PI, () => {
      w.strut(-1.7, 0.42, 0.1, 3.3, 0.24, 0, 0.02, weathered);
      w.strut(1.7, 0.42, -0.1, 3.3, 0.24, 0, 0.02, weathered);
    });
  }
  for (const x of [-hx + 0.7, hx - 0.7])
    w.box(x - 0.16, x + 0.16, 0.3, 0.6, -hz + 0.5, hz - 0.5, weathered, 'rltfk');
  // Three wheels of four.
  for (const [x, z] of [
    [-1.9, 1],
    [1.9, -1],
    [-1.9, -1],
  ] as const)
    w.at(x, 0.62, z * (hz - 0.38), z > 0 ? 0 : Math.PI, () => wheel(w, 0.62));
  w.box(-0.11, 0.11, 3.08, 3.3, -hz + 0.6, hz - 0.6, iron, 'rltbfk');
  // The arm lies as it fell: its peel on the ground, the weight up.
  w.at(0, 0, 0, 0, () => {
    w.strut(-2.7, 0.55, 1.25, 4.2, 0.3, -0.15, 0.3, paint('beam', 0x7d6a53), true);
    w.at(0, 0, 0, Math.PI, () =>
      w.strut(-1.25, 4.2, 2.7, 0.55, 0.3, -0.15, 0.3, paint('beam', 0x7d6a53)),
    );
    w.at(-2.5, 0.5, 0, 0, () => {
      w.box(-0.45, 0.35, 0.05, 0.12, -0.5, 0.5, paint('planks', 0x957a57), 'rltbfk');
      w.box(-0.45, 0.35, 0.12, 0.2, -0.5, -0.44, weathered, 'rltfk');
      w.box(-0.45, 0.35, 0.12, 0.2, 0.44, 0.5, weathered, 'rltfk');
    });
    w.box(0.75, 1.75, 3.15, 3.95, -0.55, 0.55, paint('planks', 0x6f5b43), 'rltbfk');
    w.detail(() => {
      for (const y of [3.3, 3.72]) w.box(0.72, 1.78, y, y + 0.09, -0.58, 0.58, iron, 'rlfk');
      for (let i = 0; i < 5; i++) {
        const [x, z] = [1 + (i % 3) * 0.25, -0.3 + chance(i) * 0.6];
        w.at(x, 3.92, z, i, () =>
          w.revolve(
            [
              [0.2, 0],
              [0.18, 0.13],
              [0, 0.2],
            ],
            6,
            rubble,
            { facets: true },
          ),
        );
      }
    });
  });
  // The grass and the bindweed have it.
  for (const [x, z, yaw] of [
    [-1.2, hz - 0.55, 0],
    [1.1, hz - 0.55, 0],
    [0.4, -hz + 0.55, Math.PI],
  ] as const)
    w.at(x, 0, z, yaw, () =>
      ivy(w, { x0: -0.9, x1: 0.9, top: 1.6 }, -0.2, 1.6, [], (salt) => chance(x, salt)),
    );
  return 3.4;
}

/** A spoked wheel upright in the plane z = 0, its hub at the origin. */
function wheel(w: KitWriter, r: number): void {
  const n = 14;
  const at = (radius: number, z: number, i: number): V3 => {
    const a = (i / n) * Math.PI * 2;
    return [Math.cos(a) * radius, Math.sin(a) * radius, z];
  };
  for (let i = 0; i < n; i++) {
    w.quad(
      at(r * 0.8, 0.12, i),
      at(r, 0.12, i),
      at(r, 0.12, i + 1),
      at(r * 0.8, 0.12, i + 1),
      weathered,
    );
    w.quad(at(r, 0, i), at(r, 0, i + 1), at(r, 0.12, i + 1), at(r, 0.12, i), iron);
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI;
    w.strut(
      -Math.cos(a) * r * 0.82,
      -Math.sin(a) * r * 0.82,
      Math.cos(a) * r * 0.82,
      Math.sin(a) * r * 0.82,
      0.09,
      0.03,
      0.06,
      weathered,
    );
  }
  w.box(-0.1, 0.1, -0.1, 0.1, 0, 0.2, iron, 'rltbf');
}

const HOUSES: Readonly<Record<string, (w: KitWriter, house: House) => number>> = {
  stables,
  smithy,
  dovecote,
  spring,
  bread_catapult: catapult,
};
/** Only these can hide somebody behind them. */
const TALL = new Set(['stables', 'smithy', 'dovecote']);

/** The houses of the ward on its slope. */
export function castleWard(b: CastleBuilder, landAt: (x: number, z: number) => number): void {
  const { w } = b;
  for (const { id: name, x0, x1, z0, z1 } of CASTLE_WARD_SOLIDS) {
    const draw = HOUSES[name];
    if (!draw) continue;
    const [mx, mz] = [(x0 + x1) / 2, (z0 + z1) / 2];
    const [hx, hz] = [(x1 - x0) / 2, (z1 - z0) / 2];
    const corners = [landAt(x0, z0), landAt(x1, z0), landAt(x0, z1), landAt(x1, z1)];
    const base = Math.max(...corners) - COURT;
    const deep = Math.min(...corners) - COURT - base - 0.3;
    b.begin(base, { x: mx - CX, z: mz - CZ, rot: 0 });
    const high = draw(w, { hx, hz, deep });
    if (!TALL.has(name)) continue;
    if (name !== 'dovecote') cutSolid(w, hx, -hz, name === 'smithy' ? hz - 1.5 : -hz + 0.5);
    b.hides('mass', { x0: x0 - CX, x1: x1 - CX, z0: z0 - CZ, z1: z1 - CZ }, TOWN_CUT_M, high, {
      base,
    });
  }
  bellPost(b);
  castleGarden(b, landAt);
}

/** A post against the northern pier of the outer gate with an arm over the way: the bell hangs from it (`bell` in ./castle-hooks). */
function bellPost(b: CastleBuilder): void {
  const { w } = b;
  const { x, y, z } = castleHook('bell');
  const [bx, by, bz] = [x - CX, y - COURT, z - CZ];
  b.free(w, () => {
    const foot = bz - 0.85;
    w.box(bx - 0.13, bx + 0.13, by - 4.2, by + 0.55, foot - 0.13, foot + 0.13, oak, 'rltfk');
    w.box(bx - 0.09, bx + 0.09, by + 0.03, by + 0.21, foot - 0.3, bz + 0.35, oak, 'rltbfk');
    // The brace under the arm; local x runs along it.
    w.at(bx, 0, 0, -Math.PI / 2, () =>
      w.roll(foot + 0.1, by - 0.6, 0, Math.PI / 4, () =>
        w.box(0, 0.88, -0.05, 0.05, -0.05, 0.05, oak, 'tbfk'),
      ),
    );
    w.box(bx - 0.2, bx + 0.2, by + 0.55, by + 0.63, foot - 0.2, foot + 0.2, trim, 'rltbfk');
  });
}

/** For the stones round the lime tree of the court. */
export function treeKerb(w: KitWriter, half: number, high: number): void {
  const p = { ...dressed, tint: shade(TRIM_STONE, 0.86) };
  for (const s of [-1, 1]) {
    w.box(
      -half,
      half,
      -0.2,
      high,
      s > 0 ? half - 0.24 : -half,
      s > 0 ? half : -half + 0.24,
      p,
      'rltfk',
    );
    w.box(
      s > 0 ? half - 0.24 : -half,
      s > 0 ? half : -half + 0.24,
      -0.2,
      high,
      -half + 0.24,
      half - 0.24,
      p,
      'rlt',
    );
  }
  w.quad(
    [-half + 0.24, high - 0.12, half - 0.24],
    [half - 0.24, high - 0.12, half - 0.24],
    [half - 0.24, high - 0.12, -half + 0.24],
    [-half + 0.24, high - 0.12, -half + 0.24],
    paint('plaster', 0x54422f, 'cloth', 0),
  );
}
