/**
 * H1 (docs/modules/client-castle.md): furniture of the castle, each piece in a frame of its own: x along its long side, y up from the floor it stands on,
 * its front looks to +z. Pure geometry for the town material; the light on it is baked afterwards (./castle-light).
 */
import { chance } from './castle-builder';
import { CASTLE_GOLD, CASTLE_RED, CASTLE_WINE, nineLights } from './castle-sign';
import { paint, shade } from './kit-parts';
import type { KitWriter, Paint, V2, V3 } from './kit-writer';
import { IRON, WOOD, WOOD_DARK } from './town-palette';

const OAK = 0x6f5237;
const OAK_DARK = 0x4d3826;
const LINEN = 0xd9ceb4;
const COPPER = 0xb8673c;
const CLAY = 0x9a6246;

export const iron = paint('plaster', IRON);
export const oakWood = paint('beam', OAK);
export const oakDark = paint('beam', OAK_DARK);
const planks = paint('planks', 0x80603f);
const linen = paint('plaster', LINEN, 'cloth', 0);
const copper = paint('plaster', COPPER, 'metal');
const brass = paint('plaster', CASTLE_GOLD, 'metal');
const FLAME = paint('plaster', 0xff7a22, 'ember', 0.5);
const COALS = paint('plaster', 0xff7a22, 'ember', 1);
const LIT = paint('plaster', 0x9a8f80, 'ember', 0.1);
const UNIT: readonly V2[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

const wood = (tint: number, seed: number): Paint =>
  paint('beam', shade(tint, 0.9 + 0.2 * chance(seed)));

/** Tongues of flame: crossed cards standing on `y`, seen from both sides. */
export function flames(
  w: KitWriter,
  y: number,
  cards: readonly (readonly [x: number, yaw: number, half: number, high: number])[],
): void {
  w.detail(() => {
    for (const [x, yaw, half, high] of cards)
      for (const side of [0, Math.PI])
        w.at(x, y, 0, yaw + side, () => w.decal(-half, half, 0, high, 0, FLAME));
  });
}

const SMALL_FLAME = [
  [0, 0.4, 0.075, 0.34],
  [0, 0.4 + Math.PI / 2, 0.075, 0.3],
] as const;

/** A torch in an iron basket, on a wall behind it (z = 0); the flame stands on y = 0. */
export function torch(w: KitWriter): void {
  w.detail(() => {
    w.box(-0.07, 0.07, -0.62, -0.18, 0, 0.03, iron, 'rltbf');
    w.box(-0.02, 0.02, -0.48, -0.43, 0.03, 0.26, iron, 'rltbf');
    w.at(0, 0, 0.26, 0, () => {
      w.revolve(
        [
          [0.035, -0.62],
          [0.05, -0.12],
        ],
        6,
        paint('beam', OAK_DARK),
      );
      w.revolve(
        [
          [0.05, -0.16],
          [0.1, 0.02],
        ],
        6,
        iron,
      );
      w.at(0, 0.02, 0, 0, () => w.box(-0.06, 0.06, -0.03, 0, -0.06, 0.06, COALS, 't'));
    });
  });
  w.at(0, 0, 0.26, 0, () =>
    flames(
      w,
      -0.02,
      SMALL_FLAME.map(([x, a, h, y]) => [x, a, h * 1.5, y * 1.5]),
    ),
  );
}

/** A candle on y = 0, `high` tall, burning. */
export function candle(w: KitWriter, x: number, y: number, z: number, high = 0.2): void {
  w.detail(() => {
    w.box(
      x - 0.022,
      x + 0.022,
      y,
      y + high,
      z - 0.022,
      z + 0.022,
      paint('plaster', 0xefe4c4),
      'rltfk',
    );
    w.at(x, y + high, z, 0, () =>
      flames(w, 0, [
        [0, 0.7, 0.03, 0.13],
        [0, 0.7 + Math.PI / 2, 0.03, 0.13],
      ]),
    );
  });
}

/** Three arms on a foot of iron. */
export function candlestick(w: KitWriter, x: number, y: number, z: number): void {
  w.at(x, y, z, 0.3, () => {
    w.detail(() => {
      w.revolve(
        [
          [0.11, 0],
          [0.02, 0.05],
          [0.02, 0.3],
        ],
        6,
        brass,
      );
      w.box(-0.19, 0.19, 0.22, 0.245, -0.012, 0.012, brass);
    });
    for (const [cx, up] of [
      [-0.18, 0.24],
      [0, 0.3],
      [0.18, 0.24],
    ] as const)
      candle(w, cx, up, 0, 0.16);
  });
}

/** An iron hoop with candles, hanging on its chains from y = `up` over it. */
export function hoop(w: KitWriter, radius: number, up: number, count: number): void {
  w.detail(() => {
    w.revolve(
      [
        [radius, 0],
        [radius + 0.03, 0.03],
        [radius, 0.07],
      ],
      16,
      iron,
    );
    w.revolve(
      [
        [radius - 0.01, 0.07],
        [radius - 0.05, 0.035],
        [radius - 0.01, 0],
      ],
      16,
      iron,
    );
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const foot: V3 = [Math.sin(a) * radius, 0.05, Math.cos(a) * radius];
      for (const s of [-1, 1]) {
        const wide = 0.014 * s;
        w.poly([foot, [foot[0] + wide, foot[1], foot[2] - wide], [wide, up, 0], [0, up, 0]], iron);
      }
    }
    for (let i = 0; i < count; i++) {
      const a = ((i + 0.5) / count) * Math.PI * 2;
      candle(w, Math.sin(a) * radius, 0.07, Math.cos(a) * radius, 0.16);
    }
  });
}

export interface HearthLook {
  /** Half the opening and its height (m). */
  readonly half: number;
  readonly high: number;
  readonly deep: number;
  /** Where the breast meets the ceiling (m over the floor). */
  readonly top: number;
  readonly burns: boolean;
}

/** Coals in the grate lie so high (m). */
const GRATE_M = 0.42;

/** Hearth stone, dogs, logs and coals: the wall may sink, the fire stays. */
export function hearthFoot(w: KitWriter, { half, high, deep, burns }: HearthLook): void {
  const cap = paint('stone', 0x9c9486);
  const out = half + 0.42;
  w.box(-out - 0.15, out + 0.15, 0, 0.14, 0, deep + 0.12, cap, 'rltf');
  // Fire dogs, logs and the bed of coals between them.
  const bed = half * 0.72;
  w.quad(
    [-bed, 0.2, deep - 0.4],
    [bed, 0.2, deep - 0.4],
    [bed, GRATE_M, 0.3],
    [-bed, GRATE_M, 0.3],
    COALS,
    1,
    UNIT,
  );
  w.quad(
    [-bed, GRATE_M, 0.3],
    [bed, GRATE_M, 0.3],
    [bed, 0.3, 0.05],
    [-bed, 0.3, 0.05],
    COALS,
    1,
    UNIT,
  );
  w.detail(() => {
    for (const s of [-1, 1]) {
      const x = s * (bed + 0.06);
      w.box(x - 0.03, x + 0.03, 0.14, 0.74, deep - 0.42, deep - 0.36, iron, 'rltfk');
      w.box(x - 0.025, x + 0.025, 0.24, 0.29, 0.1, deep - 0.38, iron, 'rlt');
      w.box(x - 0.055, x + 0.055, 0.74, 0.85, deep - 0.445, deep - 0.335, brass, 'rltfkb');
    }
    for (const [y, z, turn, long] of [
      [0.36, deep * 0.52, 0.1, bed * 0.95],
      [0.4, deep * 0.34, -0.14, bed * 0.85],
      [0.53, deep * 0.42, 0.22, bed * 0.7],
    ] as const)
      w.at(0, y, z, turn, () =>
        w.box(-long, long, -0.075, 0.075, -0.08, 0.08, paint('beam', 0x3a2a20), 'rltfk'),
      );
  });
  if (!burns) return;
  w.at(0, 0, deep * 0.42, 0, () =>
    flames(w, GRATE_M - 0.06, [
      [0, 0, half * 0.62, high * 0.62],
      [-half * 0.3, 0.8, half * 0.4, high * 0.5],
      [half * 0.32, -0.8, half * 0.38, high * 0.54],
    ]),
  );
}

/** Back, jambs, mantel and the breast up to the ceiling: they belong to the wall. */
export function hearthBreast(w: KitWriter, look: HearthLook, emblem = false): void {
  const { half, high, deep, top } = look;
  const out = half + 0.42;
  // Back and cheeks glow with the fire.
  w.decal(-half, half, 0.14, high + 0.3, 0.03, LIT);
  for (const s of [-1, 1]) {
    const x = s * (half - 0.005);
    const cheek: V3[] = [
      [x, 0.14, deep - 0.25],
      [x, 0.14, 0],
      [x, high + 0.2, 0],
      [x, high + 0.2, deep - 0.25],
    ];
    w.poly(
      s < 0 ? cheek : cheek.reverse(),
      LIT,
      1,
      s < 0 ? UNIT : [UNIT[3]!, UNIT[2]!, UNIT[1]!, UNIT[0]!],
    );
  }
  const light = paint('stone', 0xb9ae99);
  for (const s of [-1, 1]) {
    const [a, c] = s < 0 ? [-out, -half] : [half, out];
    w.box(a, c, 0.14, high, 0, deep - 0.2, light, 'rlf');
    // A corbel under the mantel.
    w.box(a + 0.04, c - 0.04, high - 0.34, high, deep - 0.2, deep - 0.04, light, 'rlfb', 0.85);
  }
  const lintel = 0.42;
  w.box(-out, out, high, high + lintel, 0, deep - 0.06, light, 'rlfb', 0.95);
  w.box(
    -out - 0.12,
    out + 0.12,
    high + lintel,
    high + lintel + 0.13,
    0,
    deep + 0.1,
    paint('beam', OAK_DARK),
    'rltfb',
  );
  // The breast draws in and runs up.
  const foot = high + lintel + 0.13;
  const neck = foot + 1.3;
  const [n, d] = [half * 0.82, deep * 0.62];
  const plaster = paint('plaster', 0xcbbfa6);
  w.quad(
    [-out, foot, deep - 0.15],
    [out, foot, deep - 0.15],
    [n, neck, d],
    [-n, neck, d],
    plaster,
    [0.9, 0.9, 1, 1],
  );
  for (const s of [-1, 1]) {
    const side: V3[] = [
      [s * out, foot, deep - 0.15],
      [s * out, foot, 0],
      [s * n, neck, 0],
      [s * n, neck, d],
    ];
    w.poly(s > 0 ? side : side.reverse(), plaster, 0.85);
  }
  const rows = Math.ceil((top - neck) / 1.3);
  for (let i = 0; i < rows; i++) {
    const [a, c] = [neck + ((top - neck) * i) / rows, neck + ((top - neck) * (i + 1)) / rows];
    w.box(-n, n, a, c, 0, d, plaster, 'rlf', 1 - 0.12 * (i / rows));
  }
  if (emblem) nineLights(w, 0, high + lintel * 0.5, deep - 0.05, 0.36, brass);
}

/** A chair with a high back; `grand` = the one at the head of the table, made for somebody twice as large. */
export function chair(w: KitWriter, x: number, z: number, yaw: number, grand = false): void {
  const k = grand ? 1.35 : 1;
  const [half, seat, back] = [0.25 * k * (grand ? 1.25 : 1), 0.46 * k, 1.22 * (grand ? 1.75 : 1)];
  const p = grand ? wood(OAK_DARK, 3) : wood(OAK, x * 3 + z);
  w.at(x, 0, z, yaw, () => {
    for (const sx of [-1, 1]) {
      const lx = sx * (half - 0.03);
      w.box(lx - 0.032, lx + 0.032, 0, seat, half - 0.065, half, p, 'rlfk');
      w.box(lx - 0.032, lx + 0.032, 0, back, -half, -half + 0.07, p, 'rltfk');
      w.detail(() => {
        w.box(
          lx - 0.045,
          lx + 0.045,
          back,
          back + 0.08,
          -half - 0.01,
          -half + 0.08,
          grand ? brass : p,
          'rltfk',
        );
        if (grand) w.box(lx - 0.05, lx + 0.05, seat + 0.3, seat + 0.37, -half, half, p, 'rltbf');
        if (grand)
          w.box(lx - 0.03, lx + 0.03, seat, seat + 0.3, half - 0.08, half - 0.02, p, 'rlfk');
      });
    }
    w.box(-half, half, seat - 0.06, seat, -half, half, p, 'rltbfk');
    w.box(
      -half + 0.05,
      half - 0.05,
      seat + 0.28 * k,
      back - 0.03,
      -half + 0.015,
      -half + 0.05,
      p,
      'tbfk',
    );
    w.detail(() => {
      const cushion = paint('plaster', CASTLE_WINE, 'cloth', 0);
      w.box(
        -half + 0.04,
        half - 0.04,
        seat,
        seat + 0.05,
        -half + 0.09,
        half - 0.03,
        cushion,
        'rltf',
      );
      const middle = (seat + 0.28 * k + back) / 2;
      nineLights(w, 0, middle, -half + 0.054, half * 1.1, brass);
    });
  });
}

/** A three-legged stool. */
export function stool(w: KitWriter, x: number, z: number, high = 0.44): void {
  w.at(x, 0, z, chance(x, z) * 3, () => {
    w.revolve(
      [
        [0.19, high - 0.06],
        [0.2, high],
        [0, high + 0.001],
      ],
      9,
      wood(WOOD, x),
    );
    w.detail(() => {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const [lx, lz] = [Math.sin(a) * 0.14, Math.cos(a) * 0.14];
        w.box(lx - 0.022, lx + 0.022, 0, high - 0.05, lz - 0.022, lz + 0.022, oakDark, 'rlfk');
      }
    });
  });
}

/** A heavy table on trestles, its long side along x. */
export function table(
  w: KitWriter,
  halfX: number,
  halfZ: number,
  high: number,
  trestles = 2,
): void {
  const boards = Math.max(3, Math.round(halfZ / 0.14));
  for (let i = 0; i < boards; i++) {
    const [a, c] = [-halfZ + (2 * halfZ * i) / boards, -halfZ + (2 * halfZ * (i + 1)) / boards];
    const end = 0.03 * chance(i, halfX);
    w.box(
      -halfX - end,
      halfX + end,
      high - 0.07,
      high - 0.004 * (i % 2),
      a + 0.004,
      c - 0.004,
      wood(0x84623f, i),
      i === 0 ? 'rltk' : i === boards - 1 ? 'rltf' : 'rlt',
    );
  }
  w.box(
    -halfX + 0.1,
    halfX - 0.1,
    high - 0.075,
    high - 0.07,
    -halfZ + 0.02,
    halfZ - 0.02,
    oakDark,
    'b',
    0.5,
  );
  for (let i = 0; i < trestles; i++) {
    const x = trestles === 1 ? 0 : -halfX * 0.78 + (1.56 * halfX * i) / (trestles - 1);
    w.box(x - 0.06, x + 0.06, 0, 0.08, -halfZ * 0.8, halfZ * 0.8, oakDark, 'rltfk');
    w.box(x - 0.05, x + 0.05, 0.08, high - 0.07, -halfZ * 0.34, halfZ * 0.34, oakDark, 'rlfk');
    w.box(
      x - 0.055,
      x + 0.055,
      high - 0.15,
      high - 0.07,
      -halfZ * 0.86,
      halfZ * 0.86,
      oakDark,
      'rlbfk',
    );
  }
  if (trestles > 1) w.box(-halfX * 0.78, halfX * 0.78, 0.26, 0.34, -0.035, 0.035, oakDark, 'tbfk');
}

export function bench(w: KitWriter, half: number, deep = 0.17, high = 0.45): void {
  w.box(-half, half, high - 0.06, high, -deep, deep, wood(OAK, half), 'rltbfk');
  for (const s of [-1, 1]) {
    const x = s * half * 0.78;
    w.box(x - 0.045, x + 0.045, 0, high - 0.06, -deep * 0.9, deep * 0.9, oakDark, 'rlfk');
  }
}

/** A barrel on its foot, `r` metres thick in the middle. */
export function barrel(
  w: KitWriter,
  x: number,
  z: number,
  r = 0.34,
  high = 0.92,
  open = false,
): void {
  w.at(x, 0, z, chance(x, z) * 6, () => {
    const staves = paint('planks', shade(0x8a6740, 0.88 + 0.22 * chance(z, x)));
    w.revolve(
      [
        [r * 0.82, 0],
        [r, high * 0.35],
        [r, high * 0.65],
        [r * 0.82, high],
      ],
      11,
      staves,
      {
        ao: (k, top) => (k === 0 && !top ? 0.6 : 1),
      },
    );
    w.revolve(
      [
        [r * 0.8, high - 0.03],
        [0, high - 0.029],
      ],
      11,
      open ? paint('plaster', 0x7a9aa2, 'metal') : staves,
      { ao: () => 0.82 },
    );
    w.detail(() => {
      for (const y of [0.12, 0.3, 0.7, 0.88])
        w.revolve(
          [
            [r * (y < 0.2 || y > 0.8 ? 0.9 : 1.005), high * y - 0.025],
            [r * (y < 0.2 || y > 0.8 ? 0.92 : 1.01), high * y + 0.025],
          ],
          11,
          iron,
        );
    });
  });
}

/** A barrel lying on its side along z, its middle at (x, y). */
export function caskLying(
  w: KitWriter,
  x: number,
  y: number,
  z: number,
  r: number,
  long: number,
): void {
  const n = 12;
  const staves = paint('planks', shade(0x85623c, 0.88 + 0.2 * chance(x, y)));
  const ringAt = (radius: number, at: number, i: number): V3 => {
    const a = (i / n) * Math.PI * 2;
    return [x + Math.sin(a) * radius, y + Math.cos(a) * radius, at];
  };
  const rows = [
    [r * 0.84, z - long / 2],
    [r, z - long * 0.16],
    [r, z + long * 0.16],
    [r * 0.84, z + long / 2],
  ] as const;
  for (let k = 0; k < 3; k++)
    for (let i = 0; i < n; i++) {
      const [[r0, z0], [r1, z1]] = [rows[k]!, rows[k + 1]!];
      w.quad(
        ringAt(r0, z0, i),
        ringAt(r1, z1, i),
        ringAt(r1, z1, i + 1),
        ringAt(r0, z0, i + 1),
        staves,
        i > 3 && i < 9 ? 0.65 : 1,
      );
    }
  const head = Array.from({ length: n }, (_, i) => ringAt(r * 0.82, z + long / 2 - 0.03, n - i));
  w.poly(head, planks, 0.9);
  w.detail(() => {
    w.box(
      x - 0.03,
      x + 0.03,
      y - r * 0.5,
      y - r * 0.38,
      z + long / 2 - 0.03,
      z + long / 2 + 0.12,
      wood(WOOD, 1),
      'rltbf',
    );
    for (const at of [-0.36, -0.14, 0.14, 0.36]) {
      const wide = Math.abs(at) > 0.3 ? r * 0.93 : r * 1.008;
      for (let i = 0; i < n; i++)
        w.quad(
          ringAt(wide, z + long * at - 0.025, i),
          ringAt(wide, z + long * at + 0.025, i),
          ringAt(wide, z + long * at + 0.025, i + 1),
          ringAt(wide, z + long * at - 0.025, i + 1),
          iron,
        );
    }
  });
}

export function sack(
  w: KitWriter,
  x: number,
  z: number,
  r = 0.3,
  high = 0.62,
  tint = 0xb9a075,
): void {
  w.at(x, 0, z, chance(x, z) * 6, () => {
    const p = paint('plaster', shade(tint, 0.88 + 0.2 * chance(z, x)), 'cloth', 0);
    w.revolve(
      [
        [r * 0.85, 0],
        [r, high * 0.3],
        [r * 0.8, high * 0.75],
        [r * 0.24, high * 0.9],
        [r * 0.36, high],
      ],
      8,
      p,
      {
        ao: (k, top) => (k === 0 && !top ? 0.55 : k === 3 ? 0.75 : 1),
      },
    );
  });
}

/** A chest with iron bands, its lid to the front. */
export function chest(w: KitWriter, half: number, deep: number, high: number, tint = OAK): void {
  const p = paint('planks', tint);
  w.box(-half, half, 0, high * 0.66, -deep, deep, p, 'rlfk');
  w.box(
    -half - 0.02,
    half + 0.02,
    high * 0.66,
    high * 0.72,
    -deep - 0.02,
    deep + 0.02,
    oakDark,
    'rlbfk',
  );
  // A lid of three flats.
  const ring: readonly V2[] = [
    [deep, high * 0.72],
    [deep * 0.6, high],
    [-deep * 0.6, high],
    [-deep, high * 0.72],
  ];
  for (let i = 0; i < 3; i++) {
    const [[z0, y0], [z1, y1]] = [ring[i]!, ring[i + 1]!];
    w.quad([-half, y0, z0], [half, y0, z0], [half, y1, z1], [-half, y1, z1], p);
  }
  for (const s of [-1, 1]) {
    const end = ring.map(([z, y]): V3 => [s * half, y, z]);
    w.poly(s > 0 ? end : end.reverse(), p, 0.9);
  }
  w.detail(() => {
    for (const x of [-half * 0.7, half * 0.7]) {
      w.box(x - 0.03, x + 0.03, 0, high * 0.72, -deep - 0.012, deep + 0.012, iron, 'rlfk');
      for (let i = 0; i < 3; i++) {
        const [[z0, y0], [z1, y1]] = [ring[i]!, ring[i + 1]!];
        w.quad(
          [x - 0.03, y0 + 0.012, z0],
          [x + 0.03, y0 + 0.012, z0],
          [x + 0.03, y1 + 0.012, z1],
          [x - 0.03, y1 + 0.012, z1],
          iron,
        );
      }
    }
    w.box(-0.06, 0.06, high * 0.5, high * 0.74, deep, deep + 0.035, brass, 'rltbf');
  });
}

/** A bed along z, its head at −z. `sleep`: made, rumpled by whoever just got up, or bare boards. */
export function bed(
  w: KitWriter,
  half: number,
  long: number,
  sleep: 'made' | 'rumpled' | 'bare',
  blanket = CASTLE_WINE,
): void {
  const head = wood(OAK, half + long);
  w.box(-half, half, 0, 1.02, 0, 0.07, head, 'rltfk');
  w.box(-half - 0.03, half + 0.03, 1.02, 1.09, -0.015, 0.085, oakDark, 'rltfk');
  w.box(-half, half, 0, 0.62, long - 0.07, long, head, 'rltfk');
  for (const s of [-1, 1])
    w.box(
      s * half - (s > 0 ? 0.05 : 0),
      s * half + (s > 0 ? 0 : 0.05),
      0.22,
      0.42,
      0.07,
      long - 0.07,
      head,
      'rltb',
    );
  if (sleep === 'bare') {
    for (let i = 0; i < 8; i++) {
      const z = 0.2 + ((long - 0.4) * i) / 7;
      w.box(-half + 0.05, half - 0.05, 0.34, 0.37, z - 0.06, z + 0.06, planks, 'tfk');
    }
    return;
  }
  const inner = half - 0.05;
  w.box(-inner, inner, 0.3, 0.52, 0.07, long - 0.07, linen, 'rltf');
  const cover = paint('plaster', blanket, 'cloth', 0);
  if (sleep === 'made') {
    w.box(-inner - 0.03, inner + 0.03, 0.34, 0.575, long * 0.32, long - 0.09, cover, 'rltk');
    w.box(-inner - 0.032, inner + 0.032, 0.36, 0.588, long * 0.3, long * 0.4, linen, 'rltk');
    w.box(-inner * 0.75, inner * 0.75, 0.52, 0.66, 0.12, 0.44, linen, 'rltf');
    return;
  }
  // Thrown back in folds, half on the floor; the pillow lies across.
  const rows = 6;
  for (let i = 0; i < rows; i++) {
    const at = (k: number, x: number): V3 => {
      const t = k / rows;
      const wave = 0.07 * Math.sin(k * 2.1 + x * 5) + 0.05 * Math.sin(k * 3.7);
      return [x + 0.1 * Math.sin(k), 0.6 + wave, long * (0.52 + 0.44 * t)];
    };
    for (const [a, c] of [
      [-inner * 0.7, 0],
      [0, inner],
    ] as const)
      w.quad(at(i + 1, a), at(i + 1, c), at(i, c), at(i, a), cover, 0.8 + 0.2 * (i % 2));
    const drop = (k: number): V3 => [inner + 0.24 + 0.05 * Math.sin(k * 2), 0.03, at(k, inner)[2]];
    w.quad(at(i + 1, inner), drop(i + 1), drop(i), at(i, inner), cover, [1, 0.6, 0.6, 1]);
  }
  w.at(0.08, 0.52, 0.34, 0.5, () => w.box(-0.32, 0.32, 0, 0.13, -0.16, 0.16, linen, 'rltfk'));
}

const SPINES = [
  0x7c3a2c, 0x3f5a4a, 0x35506e, 0x8a6a34, 0x5d3b52, 0x6b5a44, 0x94794e, 0x4a4238,
] as const;

/** Shelves of oak full of books, `long` metres from x = 0; `full` = share of the boards that is taken. */
export function bookcase(
  w: KitWriter,
  long: number,
  high: number,
  deep = 0.42,
  full = 0.86,
  seed = 1,
): void {
  const rows = Math.round(high / 0.44);
  const step = (high - 0.12) / rows;
  w.box(0, long, 0, high, 0, 0.03, oakDark, 'f', 0.55);
  const uprights = Math.max(1, Math.round(long / 1.5));
  for (let i = 0; i <= uprights; i++) {
    const x = (long * i) / uprights;
    w.box(Math.max(x - 0.035, 0), Math.min(x + 0.035, long), 0, high, 0, deep, oakWood, 'rlf');
  }
  w.box(-0.04, long + 0.04, high, high + 0.1, 0, deep + 0.05, oakDark, 'rltbf');
  for (let r = 0; r <= rows - 1; r++) {
    const y = 0.1 + r * step;
    w.box(0.03, long - 0.03, y - 0.035, y, 0, deep - 0.01, oakWood, 'tbf');
    w.detail(() => {
      for (let i = 0; i < uprights; i++) {
        let x = (long * i) / uprights + 0.05;
        const end = (long * (i + 1)) / uprights - 0.05;
        for (let n = 0; x < end - 0.05; n++) {
          const roll = (salt: number) => chance(seed * 7 + r * 13 + i * 31 + n, salt);
          const wide = 0.045 + 0.075 * roll(1);
          if (roll(2) > full || x + wide > end) {
            x += 0.08 + 0.2 * roll(3);
            continue;
          }
          const tall = (step - 0.09) * (0.68 + 0.3 * roll(4));
          const front = deep - 0.05 - 0.09 * roll(5);
          const p = paint(
            'plaster',
            shade(SPINES[Math.floor(roll(6) * SPINES.length)]!, 0.8 + 0.4 * roll(7)),
          );
          w.box(x, x + wide - 0.006, y, y + tall, 0.05, front, p, n % 2 ? 'tf' : 'tfr', 0.92);
          if (roll(8) > 0.6)
            w.panel(x, x + wide - 0.006, y + tall * 0.72, y + tall * 0.8, front + 0.003, brass);
          x += wide;
        }
      }
    });
  }
}

export function jug(
  w: KitWriter,
  x: number,
  y: number,
  z: number,
  r: number,
  high: number,
  tint = CLAY,
): void {
  w.detail(() =>
    w.at(x, y, z, 0, () =>
      w.revolve(
        [
          [r * 0.6, 0],
          [r, high * 0.4],
          [r * 0.5, high * 0.8],
          [r * 0.62, high],
          [r * 0.4, high * 0.98],
        ],
        8,
        paint('plaster', tint),
      ),
    ),
  );
}

export function plate(
  w: KitWriter,
  x: number,
  y: number,
  z: number,
  r = 0.13,
  tint = 0xb9b2a2,
): void {
  w.detail(() =>
    w.at(x, y, z, 0, () =>
      w.revolve(
        [
          [r * 0.6, 0],
          [r, 0.025],
          [r * 0.7, 0.014],
          [0, 0.013],
        ],
        9,
        paint('plaster', tint, 'metal'),
      ),
    ),
  );
}

/** A copper pan hanging flat on a wall (z = 0), its ring on y = 0. */
export function pan(w: KitWriter, x: number, r: number): void {
  w.detail(() => {
    w.box(x - 0.018, x + 0.018, -r * 1.5, 0, 0.02, 0.05, iron, 'rltf');
    const n = 12;
    const rim = Array.from({ length: n }, (_, i): V3 => {
      const a = (i / n) * Math.PI * 2;
      return [x + Math.cos(a) * r, -r * 2.3 + Math.sin(a) * r, 0.09];
    });
    w.poly(rim, copper);
    for (let i = 0; i < n; i++) {
      const [a, c] = [rim[i]!, rim[(i + 1) % n]!];
      w.quad([a[0], a[1], 0.01], [c[0], c[1], 0.01], c, a, copper, 0.7);
    }
  });
}

/** A bundle of herbs, onions or a ham on a string from y = 0 downwards. */
export function hanging(
  w: KitWriter,
  x: number,
  z: number,
  kind: 'herbs' | 'onions' | 'ham',
): void {
  w.detail(() =>
    w.at(x, 0, z, chance(x, z) * 3, () => {
      w.box(-0.006, 0.006, -0.18, 0, -0.006, 0.006, iron, 'rlfk');
      if (kind === 'herbs')
        w.revolve(
          [
            [0, -0.62],
            [0.13, -0.56],
            [0.05, -0.24],
            [0.02, -0.18],
          ],
          6,
          paint('plaster', 0x74804a, 'cloth', 0),
        );
      else if (kind === 'ham')
        w.revolve(
          [
            [0, -0.72],
            [0.15, -0.6],
            [0.17, -0.42],
            [0.05, -0.2],
            [0.03, -0.14],
          ],
          8,
          paint('plaster', 0x8c4a38),
        );
      else
        for (let i = 0; i < 5; i++)
          w.at(0.035 * Math.sin(i * 2.2), -0.24 - i * 0.085, 0.035 * Math.cos(i * 2.2), 0, () =>
            w.revolve(
              [
                [0, -0.05],
                [0.055, 0],
                [0, 0.06],
              ],
              6,
              paint('plaster', i % 2 ? 0xc99a52 : 0xb9803c),
            ),
          );
    }),
  );
}

/** Logs in a stack, their ends to the front (z = `deep`), `half` wide. */
export function logs(w: KitWriter, half: number, deep: number, rows: number, r = 0.09): void {
  w.detail(() => {
    for (let row = 0; row < rows; row++) {
      const count = Math.max(1, Math.floor((half * 2) / (r * 2)) - (row % 2));
      for (let i = 0; i < count; i++) {
        const [x, y] = [-half + r + i * r * 2 + (row % 2) * r, r + row * r * 1.75];
        const back = 0.04 * chance(i, row);
        const p = paint('beam', shade(0x5a4330, 0.85 + 0.3 * chance(row, i)));
        const ringAt = (z: number): V3[] =>
          Array.from({ length: 5 }, (_, k): V3 => {
            const a = (k / 5) * Math.PI * 2 + 0.3;
            return [x + Math.cos(a) * r, y + Math.sin(a) * r, z];
          });
        const [f, k] = [ringAt(deep - back), ringAt(0)];
        w.poly(f, paint('planks', shade(0xb99364, 0.85 + 0.25 * chance(i, row + 3))));
        if (row === rows - 1 || i === 0 || i === count - 1)
          for (let e = 0; e < 5; e++)
            w.quad(f[e]!, k[e]!, k[(e + 1) % 5]!, f[(e + 1) % 5]!, p, 0.9);
      }
    }
  });
}

/** A flat carpet with a border and a fringe at both ends, long side along z. */
export function carpet(
  w: KitWriter,
  halfX: number,
  halfZ: number,
  y: number,
  tint = CASTLE_WINE,
  rim = 0xb5a47c,
): void {
  const cloth = (t: number) => paint('plaster', t, 'cloth', 0);
  // In strips, so that the light of the room lies on it.
  const count = Math.ceil(halfZ / 0.6);
  for (let i = 0; i < count; i++) {
    const [a, c] = [-halfZ + (2 * halfZ * i) / count, -halfZ + (2 * halfZ * (i + 1)) / count];
    const strip = (x0: number, x1: number, up: number, t: number) =>
      w.quad([x0, y + up, c], [x1, y + up, c], [x1, y + up, a], [x0, y + up, a], cloth(t));
    strip(-halfX, halfX, 0, tint);
    for (const s of [-1, 1]) {
      const edge = s * (halfX - 0.13);
      strip(edge - 0.035, edge + 0.035, 0.006, rim);
    }
  }
  w.detail(() => {
    for (const s of [-1, 1]) {
      const z = s * (halfZ - 0.16);
      w.quad(
        [-halfX + 0.1, y + 0.006, z + 0.035],
        [halfX - 0.1, y + 0.006, z + 0.035],
        [halfX - 0.1, y + 0.006, z - 0.035],
        [-halfX + 0.1, y + 0.006, z - 0.035],
        cloth(rim),
      );
    }
  });
}

/** A round shield with the sign, flat on a wall (z = 0). */
export function shield(w: KitWriter, x: number, y: number, r: number, tint = CASTLE_RED): void {
  w.detail(() => {
    const n = 14;
    const rim = (radius: number, z: number) =>
      Array.from({ length: n }, (_, i): V3 => {
        const a = (i / n) * Math.PI * 2;
        return [x + Math.cos(a) * radius, y + Math.sin(a) * radius, z];
      });
    const [outer, inner, wall] = [rim(r, 0.05), rim(r * 0.86, 0.08), rim(r, 0)];
    for (let i = 0; i < n; i++) {
      const k = (i + 1) % n;
      w.quad(wall[i]!, wall[k]!, outer[k]!, outer[i]!, iron);
      w.quad(outer[i]!, outer[k]!, inner[k]!, inner[i]!, paint('plaster', 0x6d6a64, 'metal'));
    }
    w.poly(inner, paint('planks', tint));
    nineLights(w, x, y, 0.09, r * 1.3, brass);
  });
}

/** A halberd leaning on a wall (z = 0), its foot `out` metres before it. */
export function halberd(w: KitWriter, x: number, out: number, long = 2.5): void {
  w.detail(() => {
    const steel = paint('plaster', 0xa3a8ac, 'metal');
    const [y0, y1] = [0.02, long];
    const zAt = (y: number) => out * (1 - y / long) + 0.05;
    const shaft = (half: number, from: number, to: number, p: Paint) => {
      const c = (sx: number, sz: number, y: number): V3 => [x + sx * half, y, zAt(y) + sz * half];
      for (const [[ax, az], [bx, bz]] of [
        [
          [-1, 1],
          [1, 1],
        ],
        [
          [1, 1],
          [1, -1],
        ],
        [
          [-1, -1],
          [-1, 1],
        ],
      ] as const)
        w.quad(c(ax, az, from), c(bx, bz, from), c(bx, bz, to), c(ax, az, to), p);
    };
    shaft(0.02, y0, y1 - 0.35, wood(WOOD, x));
    shaft(0.03, y1 - 0.6, y1 - 0.32, iron);
    const z = zAt(y1 - 0.4) + 0.02;
    const blade: V3[] = [
      [x + 0.02, y1 - 0.56, z],
      [x + 0.26, y1 - 0.62, z],
      [x + 0.3, y1 - 0.4, z],
      [x + 0.24, y1 - 0.26, z],
      [x + 0.02, y1 - 0.38, z],
    ];
    w.poly(blade, steel);
    w.poly(
      [
        [x - 0.04, y1 - 0.36, z],
        [x + 0.04, y1 - 0.36, z],
        [x, y1 + 0.12, z],
      ],
      steel,
    );
    w.poly(
      [
        [x - 0.02, y1 - 0.52, z],
        [x - 0.02, y1 - 0.4, z],
        [x - 0.2, y1 - 0.5, z],
      ],
      steel,
    );
  });
}

/** Panelling of oak on the face of a wall (z = 0) from x0 to x1, `high` metres: rails, stiles and set back boards. */
export function panelling(w: KitWriter, x0: number, x1: number, high: number): void {
  const count = Math.max(1, Math.round((x1 - x0) / 0.9));
  const wide = (x1 - x0) / count;
  const board = paint('planks', 0x71553a);
  for (let i = 0; i < count; i++) {
    const [a, c] = [x0 + wide * i, x0 + wide * (i + 1)];
    w.panel(a, c, 0, high * 0.5, 0.03, board, 0.72, 0.95);
    w.panel(a, c, high * 0.5, high, 0.03, board, 0.95, 0.9);
  }
  w.detail(() => {
    for (let i = 0; i <= count; i++) {
      const x = x0 + wide * i;
      w.box(Math.max(x - 0.05, x0), Math.min(x + 0.05, x1), 0, high, 0.03, 0.065, oakWood, 'rlf');
    }
    for (const [low, up] of [
      [0, 0.16],
      [high * 0.62, high * 0.68],
    ] as const)
      w.box(x0, x1, low, up, 0.03, 0.07, oakWood, 'tbf');
    w.box(x0, x1, high, high + 0.08, 0, 0.12, oakDark, 'rltbf');
  });
}

/** An empty pole for a banner with its two hooks, on a wall (z = 0); the cloth belongs to whoever earned it. */
export function bannerPole(w: KitWriter, half: number): void {
  w.detail(() => {
    w.box(-half - 0.1, half + 0.1, -0.03, 0.03, 0.05, 0.11, oakDark, 'rltbfk');
    for (const s of [-1, 1]) {
      w.box(s * half - 0.02, s * half + 0.02, -0.03, 0.12, 0, 0.13, iron, 'rltbf');
      w.box(
        s * (half + 0.1) - 0.05,
        s * (half + 0.1) + 0.05,
        -0.05,
        0.05,
        0.03,
        0.13,
        brass,
        'rltbfk',
      );
    }
  });
}

/** Wooden shutters, brooms and whatever else is only a few boards: a plank from one point to another, on the plane z. */
export const darkWood = paint('beam', WOOD_DARK);
