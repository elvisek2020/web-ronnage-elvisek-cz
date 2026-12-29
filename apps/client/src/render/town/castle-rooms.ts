/**
 * H1 (docs/modules/client-castle.md „Místnosti“): what stands and hangs in the rooms of the castle, one writer per room (one mesh, at most 15 000 triangles). What stops
 * people stands exactly on `CASTLE_FURNITURE` of the plan; whatever hangs on a wall is written into that wall and goes with it.
 * Nothing here changes with a quest: flames of the great hearth, plates, banners and armours come from `render/castle-life`.
 */
import { CASTLE, CASTLE_FURNITURE, CASTLE_ROOMS } from '@ronnage/shared';
import { chance, GRAND_STAIRS, treadsOf, type CastleBuilder } from './castle-builder';
import { CASTLE_HOOKS, HALL_TABLE } from './castle-hooks';
import type { CastleRoomId } from './castle-light';
import {
  bannerPole,
  barrel,
  bed,
  bench,
  bookcase,
  candle,
  candlestick,
  carpet,
  caskLying,
  chair,
  chest,
  darkWood,
  flames,
  halberd,
  hanging,
  hearthBreast,
  hearthFoot,
  hoop,
  iron,
  jug,
  logs,
  oakDark,
  oakWood,
  pan,
  panelling,
  plate,
  sack,
  shield,
  stool,
  table,
  torch,
  type HearthLook,
} from './castle-pieces';
import { CASTLE_GOLD, CASTLE_WINE } from './castle-sign';
import { paint, shade } from './kit-parts';
import type { KitWriter, Paint } from './kit-writer';
import { TRIM_STONE } from './town-palette';

const { x: CX, z: CZ, court: COURT, walk: WALK, room: ROOM } = CASTLE;
const BUNKS = 0.2;

interface Area {
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
}
const FURNITURE = CASTLE_FURNITURE.map(({ id, x0, x1, z0, z1 }) => ({
  ...{ id, x0: x0 - CX, x1: x1 - CX, z0: z0 - CZ, z1: z1 - CZ },
}));
/** The cells of a piece round the middle of the court. */
function cellsOf(id: string): Area {
  const piece = FURNITURE.find((one) => one.id === id);
  if (!piece) throw new Error(`castle: no furniture "${id}"`);
  return piece;
}

/** Floor in slabs or boards, darker under the furniture and along the walls: the shade is baked, so it is there on every preset. */
const SLAB_M = 0.5;
function floorOf(
  w: KitWriter,
  area: Area,
  y: number,
  look: (i: number, j: number) => Paint,
  leaveOut?: Area,
): void {
  const { x0, x1, z0, z1 } = area;
  const [nx, nz] = [Math.round((x1 - x0) / SLAB_M), Math.round((z1 - z0) / SLAB_M)];
  const near = FURNITURE.filter((p) => p.x1 > x0 && p.x0 < x1 && p.z1 > z0 && p.z0 < z1);
  const shadeAt = (x: number, z: number) => {
    const wall = Math.min(x - x0, x1 - x, z - z0, z1 - z);
    let light = 1 - 0.34 * Math.exp(-wall / 0.5);
    for (const p of near) {
      const [dx, dz] = [Math.max(p.x0 - x, 0, x - p.x1), Math.max(p.z0 - z, 0, z - p.z1)];
      const inside = Math.min(x - p.x0, p.x1 - x, z - p.z0, p.z1 - z);
      const away = inside > 0 ? -inside : Math.hypot(dx, dz);
      light *= 1 - 0.46 * Math.min(Math.exp(-(away + 0.25) / 0.36), 1);
    }
    return light;
  };
  const at = (k: number, from: number, to: number, n: number) => from + ((to - from) * k) / n;
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const [a, c] = [at(i, x0, x1, nx), at(i + 1, x0, x1, nx)];
      const [e, g] = [at(j, z0, z1, nz), at(j + 1, z0, z1, nz)];
      if (leaveOut && a >= leaveOut.x0 && c <= leaveOut.x1 && e >= leaveOut.z0 && g <= leaveOut.z1)
        continue;
      w.quad([a, y, g], [c, y, g], [c, y, e], [a, y, e], look(i, j), [
        ...[shadeAt(a, g), shadeAt(c, g), shadeAt(c, e), shadeAt(a, e)],
      ]);
    }
}
/** A finger over the floor of the shell. */
const SKIN_M = 0.02;

/** Slabs of a metre, no two of one colour; `second` = every other one of another stone. */
const slabs =
  (tint: number, second = tint) =>
  (i: number, j: number): Paint => {
    const [a, c] = [Math.floor((i + (Math.floor(j / 2) % 2)) / 2), Math.floor(j / 2)];
    return paint('stone', shade((a + c) % 2 ? tint : second, 0.88 + 0.22 * chance(a, c)));
  };
const planksOf = (tint: number) => (i: number, j: number) =>
  paint('planks', shade(tint, 0.93 + 0.12 * chance(Math.floor(i / 2), Math.floor(j / 6))));

/** Frames of the four walls of a room: x along the wall as one looks at it, z out of it. */
interface Walls {
  readonly north: number;
  readonly south: number;
  readonly west: number;
  readonly east: number;
}
type Side = keyof Walls;
function against(
  w: KitWriter,
  walls: Walls,
  side: Side,
  along: number,
  y: number,
  draw: () => void,
) {
  const yaw = { north: 0, south: Math.PI, west: Math.PI / 2, east: -Math.PI / 2 }[side];
  if (side === 'north' || side === 'south') w.at(along, y, walls[side], yaw, draw);
  else w.at(walls[side], y, along, yaw, draw);
}

interface Room {
  readonly b: CastleBuilder;
  readonly w: KitWriter;
  readonly id: CastleRoomId;
  readonly walls: Walls;
  readonly y: number;
}
/** Something on a wall: written into the wall `name`. */
function hang(
  r: Room,
  name: string,
  side: Side,
  along: number,
  up: number,
  draw: () => void,
): void {
  r.b.on(name, r.w, () => against(r.w, r.walls, side, along, r.y + up, draw));
}
/** Something on its own feet. */
const stand = (r: Room, x: number, z: number, yaw: number, draw: () => void, up = 0) =>
  loose(r, () => r.w.at(x, r.y + up, z, yaw, draw));
/** Upstairs the things of a room are one piece: they go for whoever stands behind them. On the ground nothing is that high. */
function loose(r: Room, draw: () => void): void {
  if (r.y === WALK) r.b.on(`${r.id}_things`, r.w, draw);
  else r.b.free(r.w, draw);
}

/** A burning torch on a wall, with its light. */
function torchAt(r: Room, name: string, side: Side, along: number, up = 2.75, power = 1): void {
  hang(r, name, side, along, up, () => torch(r.w));
  const out = 0.35;
  const { walls } = r;
  const at = {
    north: [along, walls.north + out],
    south: [along, walls.south - out],
    west: [walls.west + out, along],
    east: [walls.east - out, along],
  }[side] as [number, number];
  r.b.lamp(r.id, at[0], r.y + up + 0.25, at[1], power);
}

/** A hearth against the northern wall over its cells; the fire is a lamp whether flames stand on it or not. */
function hearthAt(
  r: Room,
  name: string,
  x: number,
  look: HearthLook,
  power: number,
  emblem = false,
): void {
  hang(r, name, 'north', x, 0, () => hearthBreast(r.w, look, emblem));
  r.b.free(r.w, () => against(r.w, r.walls, 'north', x, r.y, () => hearthFoot(r.w, look)));
  r.b.lamp(r.id, x, r.y + 0.8, r.walls.north + look.deep + 0.25, power);
  // The mantel and the breast over it hide more than the wall behind them.
  for (const [halfX, deep, high] of [
    [look.half + 0.42, look.deep, look.high + 1.2],
    [look.half * 0.9, look.deep * 0.66, look.top],
  ] as const) {
    const z = r.walls.north + deep / 2;
    r.b.part(name, { x, z, halfX, halfZ: deep / 2, yMin: r.y + look.high, yMax: r.y + high });
  }
}

// --- the hall ---------------------------------------------------------------------------------

function hall(r: Room): void {
  const { w, b, y, walls } = r;
  const area = { x0: walls.west, x1: walls.east, z0: walls.north, z1: walls.south };
  b.free(w, () => {
    floorOf(w, area, y + SKIN_M, slabs(0x93826a, 0x82735c));
    w.at(10, 0, -12.7, 0, () => carpet(w, 0.95, 2.15, y + SKIN_M + 0.02));
  });
  // Oak between the doors and the hearth.
  hang(r, 'hall_north', 'north', 0, 0, () => {
    panelling(w, walls.west, 8, 1.9);
    panelling(w, 12, walls.east, 1.9);
  });
  hang(r, 'hall_west', 'west', 0, 0, () => {
    panelling(w, 14.95, 25, 1.9);
    panelling(w, 10.45, 11.65, 1.9);
  });
  hang(r, 'hall_east', 'east', 0, 0, () => {
    panelling(w, -25, -14.95, 1.9);
    panelling(w, -11.85, -10.45, 1.9);
  });
  hang(r, 'hall_south', 'south', 0, 0, () => {
    panelling(w, -8.2, -walls.west, 1.9);
    panelling(w, -walls.east, -11.8, 1.9);
  });
  hearthAt(
    r,
    'hall_north',
    10,
    { half: 1.15, high: 1.75, deep: 1.35, top: 9, burns: false },
    1.5,
    true,
  );
  // Banners will hang here, one for each chapter; poles and hooks were always there.
  for (const hook of CASTLE_HOOKS.values()) {
    if (!hook.id.startsWith('banner_')) continue;
    const [x, z] = [hook.x - CX, hook.z - CZ];
    const wall = hook.yaw > 0.1 ? 'hall_west' : hook.yaw < -0.1 ? 'hall_east' : 'hall_north';
    b.on(wall, w, () => {
      const back = hook.id === 'banner_hearth' ? 0.02 : 0.08;
      const [ox, oz] = [Math.sin(hook.yaw) * back, Math.cos(hook.yaw) * back];
      w.at(x - ox, hook.y - COURT, z - oz, hook.yaw, () =>
        bannerPole(w, hook.id === 'banner_hearth' ? 1.05 : 0.65),
      );
    });
  }
  for (const x of [5.2, 14.8]) torchAt(r, 'hall_north', 'north', x);
  for (const z of [-18.7, -11.35]) {
    torchAt(r, 'hall_west', 'west', z);
    torchAt(r, 'hall_east', 'east', z);
  }
  // One table, nine chairs.
  stand(r, HALL_TABLE.x, HALL_TABLE.z, Math.PI / 2, () => {
    table(w, HALL_TABLE.halfZ, HALL_TABLE.halfX, HALL_TABLE.high, 3);
    // Kunhuta's place: she eats alone.
    plate(w, -2, HALL_TABLE.high, 0.52);
    jug(w, -1.65, HALL_TABLE.high, 0.4, 0.07, 0.2);
  });
  for (let i = 1; i <= 9; i++) {
    const seat = CASTLE_HOOKS.get(`chair_${i}`)!;
    b.free(w, () => w.at(0, y, 0, 0, () => chair(w, seat.x - CX, seat.z - CZ, seat.yaw, i === 9)));
  }
  for (const z of [-19.6, -16.7]) stand(r, 10, z, 0, () => candlestick(w, 0, HALL_TABLE.high, 0));
  b.lamp('hall', 10, y + 1.5, -18.1, 0.7);
  // Sideboard with what nine people need.
  const side = cellsOf('hall_sideboard');
  stand(r, walls.west, (side.z0 + side.z1) / 2, Math.PI / 2, () => {
    const half = (side.z1 - side.z0) / 2 - 0.08;
    w.box(-half, half, 0.08, 0.92, 0.04, 0.6, oakWood, 'rlf');
    w.box(-half - 0.04, half + 0.04, 0.92, 0.99, 0, 0.66, oakDark, 'rltbf');
    w.box(-half, half, 0, 0.08, 0.04, 0.55, oakDark, 'rlf');
    w.detail(() => {
      for (let i = 0; i < 4; i++) {
        const x = -half + ((i + 0.5) / 4) * 2 * half;
        w.box(x - half / 4 + 0.05, x + half / 4 - 0.05, 0.16, 0.84, 0.6, 0.625, darkWood, 'rltbf');
        w.box(x - 0.03, x + 0.03, 0.48, 0.54, 0.625, 0.66, iron, 'rltbf');
      }
    });
    for (const [x, n] of [
      [-1.2, 5],
      [-0.75, 4],
    ] as const)
      for (let i = 0; i < n; i++) plate(w, x, 0.99 + i * 0.028, 0.32, 0.15);
    for (const x of [-0.2, 0.15, 0.5])
      jug(w, x, 0.99, 0.3, 0.085, 0.26, x === 0.15 ? 0x8a8f92 : 0x9a6246);
    jug(w, 1.1, 0.99, 0.3, 0.14, 0.36, 0x6f5a48);
  });
  // Barrels: one of them is a seat for whoever has no chair.
  const cellar = cellsOf('hall_barrels');
  b.free(w, () =>
    w.at(0, y, 0, 0, () => {
      const z = (cellar.z0 + cellar.z1) / 2;
      w.at(walls.east - 0.62, 0, z - 0.6, -Math.PI / 2, () => {
        for (const x of [-0.72, 0.72]) caskLying(w, x, 0.62, 0, 0.5, 1.05);
        w.box(-1.35, 1.35, 0, 0.14, -0.4, -0.25, oakDark, 'rltfk');
        w.box(-1.35, 1.35, 0, 0.14, 0.25, 0.4, oakDark, 'rltfk');
      });
      barrel(w, walls.east - 0.6, z + 1.25, 0.36, 0.85);
    }),
  );
  stand(r, 13.75, walls.north + 0.06, 0, () => {
    w.box(-0.74, -0.68, 0, 0.8, 0, 0.62, iron, 'rltf');
    w.box(0.68, 0.74, 0, 0.8, 0, 0.62, iron, 'rltf');
    logs(w, 0.66, 0.6, 4);
  });
  // Over the table hangs one hoop, thin enough to look through.
  b.hang('hall', (own) => own.at(10, y + 5.4, -17.9, 0.2, () => hoop(own, 1.15, 3.1, 12)));
  b.lamp('hall', 10, y + 5.45, -17.9, 1.5);
}

// --- the kitchen ------------------------------------------------------------------------------

function kitchen(r: Room): void {
  const { w, b, y, walls } = r;
  const area = { x0: walls.west, x1: walls.east, z0: walls.north, z1: walls.south };
  b.free(w, () =>
    floorOf(w, area, y + SKIN_M, (i, j) =>
      paint('brick', shade(0xb5866c, 0.92 + 0.14 * chance(i, j))),
    ),
  );
  const fire: HearthLook = { half: 1.2, high: 1.7, deep: 1.35, top: 9, burns: true };
  hearthAt(r, 'kitchen_north', 22, fire, 2.2);
  // The kettle on its crane, soup for nine in it.
  stand(r, 22, walls.north + 0.72, 0, () => {
    w.detail(() => {
      w.box(-1.02, -0.97, 0.14, 1.62, -0.55, -0.5, iron, 'rlf');
      w.box(-1.02, 0.12, 1.54, 1.6, -0.06, 0, iron, 'rltbf');
      w.box(0.05, 0.07, 1.18, 1.55, -0.04, -0.02, iron, 'rlfk');
      w.at(0.06, 0.72, -0.03, 0, () => {
        w.revolve(
          [
            [0.14, 0],
            [0.32, 0.12],
            [0.34, 0.3],
            [0.27, 0.42],
            [0.3, 0.46],
          ],
          12,
          iron,
        );
        w.revolve(
          [
            [0.27, 0.4],
            [0, 0.401],
          ],
          12,
          paint('plaster', 0xb98445),
        );
      });
    });
  });
  // The oven beside it.
  stand(r, 24.7, walls.north, 0, () => {
    const brick = paint('brick', 0xa87a63);
    w.box(-0.9, 0.9, 0, 1, 0, 1.4, brick, 'rlf');
    w.box(-0.95, 0.95, 1, 1.08, 0, 1.46, paint('plaster', shade(TRIM_STONE, 0.85)), 'rltf');
    w.at(0, 1.08, 0.66, 0, () =>
      w.revolve(
        [
          [0.86, 0],
          [0.8, 0.42],
          [0.5, 0.76],
          [0, 0.88],
        ],
        14,
        paint('plaster', 0xcdbda2),
        {
          ao: (k, top) => (k === 0 && !top ? 0.75 : 1),
        },
      ),
    );
    w.box(-0.36, 0.36, 1.08, 1.56, 1.2, 1.47, brick, 'rltf');
    w.panel(-0.24, 0.24, 1.1, 1.44, 1.475, paint('plaster', 0x211a16));
    w.at(0, 1.1, 1.485, 0, () => flames(w, 0, [[0, 0, 0.2, 0.2]]));
    w.box(-0.42, 0.42, 0.05, 0.55, 1.4, 1.41, paint('plaster', 0x2a211b), 'f');
    logs(w, 0.38, 1.44, 2, 0.08);
  });
  b.lamp('kitchen', 24.7, y + 1.4, walls.north + 1.7, 0.7);
  hang(r, 'kitchen_north', 'north', 0, 2.75, () => {
    for (const [x, s] of [
      [18.75, 0.17],
      [19.25, 0.2],
      [19.85, 0.15],
    ] as const)
      pan(w, x, s);
  });
  // Oak halfway up the high walls, boards where one brushes past.
  for (const [name, side, x0, x1] of [
    ['kitchen_north', 'north', walls.west, walls.east],
    ['hall_east', 'west', 10.4, 25.05],
    ['kitchen_east', 'east', -25.05, -10.4],
    ['kitchen_south', 'south', -walls.east, -walls.west],
  ] as const)
    hang(r, name, side, 0, 0, () => {
      for (const up of [4.1, 7.4]) w.box(x0, x1, up, up + 0.26, 0, 0.13, oakDark, 'tbf');
      const posts = Math.round((x1 - x0) / 2.45);
      for (let i = 0; i <= posts; i++) {
        const x = x0 + ((x1 - x0) * i) / posts;
        w.box(Math.max(x - 0.1, x0), Math.min(x + 0.1, x1), 4.36, 7.4, 0, 0.09, oakWood, 'rlf');
        w.box(Math.max(x - 0.1, x0), Math.min(x + 0.1, x1), 7.66, 8.9, 0, 0.09, oakWood, 'rlf');
      }
    });
  hang(r, 'hall_east', 'west', 0, 0, () => {
    panelling(w, 14.75, 25.05, 1.3);
    panelling(w, 10.4, 12.05, 1.3);
  });
  // The table of the cook, between her and the fire.
  const work = cellsOf('kitchen_table');
  stand(r, (work.x0 + work.x1) / 2, (work.z0 + work.z1) / 2, 0, () => {
    table(w, 1.4, 0.6, 0.86, 2);
    const loaf = paint('plaster', 0xb07a3f);
    w.detail(() => {
      for (const [x, z, turn] of [
        [-1, 0.1, 0.4],
        [-0.62, -0.2, 1.2],
      ] as const)
        w.at(x, 0.86, z, turn, () =>
          w.revolve(
            [
              [0.17, 0],
              [0.18, 0.06],
              [0.1, 0.13],
              [0, 0.145],
            ],
            9,
            loaf,
          ),
        );
      w.box(0.1, 0.75, 0.86, 0.885, -0.3, 0.25, paint('planks', 0xb69668), 'rltfk');
      for (const [x, z] of [
        [0.28, -0.1],
        [0.42, 0.06],
        [0.55, -0.12],
      ] as const)
        w.at(x, 0.885, z, 0, () =>
          w.revolve(
            [
              [0, 0],
              [0.05, 0.045],
              [0, 0.09],
            ],
            6,
            paint('plaster', 0xc7652f),
          ),
        );
      w.box(0.86, 0.9, 0.86, 0.9, -0.12, 0.2, iron, 'rltfk');
    });
    plate(w, 1.12, 0.86, 0.2, 0.17, 0x9b8f7c);
    jug(w, -0.2, 0.86, -0.3, 0.1, 0.24);
    candle(w, 1.25, 0.86, -0.35, 0.14);
  });
  // A dresser along the eastern wall: plates for sixty, pots, bread.
  const dresser = cellsOf('kitchen_counter');
  stand(r, walls.east, (dresser.z0 + dresser.z1) / 2, -Math.PI / 2, () => {
    const half = (dresser.z1 - dresser.z0) / 2 - 0.1;
    const doors = 6;
    w.box(-half, half, 0.08, 0.88, 0, 0.72, paint('planks', 0x7b5e41), 'rlf');
    w.box(-half - 0.03, half + 0.03, 0.88, 0.96, 0, 0.8, oakDark, 'rltbf');
    w.box(-half, half, 0, 0.08, 0, 0.64, oakDark, 'rlf');
    w.detail(() => {
      for (let i = 0; i < doors; i++) {
        const x = -half + ((i + 0.5) / doors) * 2 * half;
        const wide = half / doors - 0.05;
        w.box(x - wide, x + wide, 0.15, 0.82, 0.72, 0.745, oakWood, 'rltbf');
        w.box(x + wide - 0.12, x + wide - 0.07, 0.46, 0.53, 0.745, 0.78, iron, 'rltbf');
      }
    });
    for (const [x, n, size] of [
      [-3, 9, 0.16],
      [-2.6, 7, 0.16],
      [-2.2, 8, 0.15],
    ] as const)
      for (let i = 0; i < n; i++) plate(w, x, 0.96 + i * 0.026, 0.4, size, 0xcfc6b4);
    for (const [x, size, high] of [
      [-1.4, 0.15, 0.3],
      [-1, 0.12, 0.24],
      [1.6, 0.17, 0.4],
      [2.1, 0.13, 0.28],
      [2.5, 0.1, 0.2],
    ] as const)
      jug(w, x, 0.96, 0.42, size, high, chance(x) > 0.5 ? 0x9a6246 : 0x6d7a6a);
    w.detail(() => {
      for (let i = 0; i < 4; i++)
        w.at(2.95 + 0.1 * (i % 2), 0.96 + 0.1 * Math.floor(i / 2), 0.3 + 0.24 * (i % 2), i, () =>
          w.revolve(
            [
              [0.14, 0],
              [0.15, 0.05],
              [0.07, 0.11],
              [0, 0.12],
            ],
            8,
            paint('plaster', 0xa87139),
          ),
        );
    });
  });
  hang(r, 'kitchen_east', 'east', 0, 0, () => {
    // Shelves on both sides of the window.
    for (const [x0, x1] of [
      [-18.8, -16.6],
      [-14.4, -12.2],
    ] as const)
      for (const up of [1.65, 2.15]) {
        w.box(x0, x1, up - 0.04, up, 0, 0.3, oakWood, 'rltbf');
        for (let i = 0; i < 6; i++) {
          const x = x0 + 0.2 + (i * (x1 - x0 - 0.4)) / 5;
          jug(
            w,
            x,
            up,
            0.15,
            0.07 + 0.03 * chance(x, up),
            0.16 + 0.1 * chance(up, x),
            [0x9a6246, 0x7d8b72, 0xc3b79c][i % 3],
          );
        }
      }
    for (const [x, s] of [
      [-20.2, 0.16],
      [-20.75, 0.21],
      [-21.4, 0.18],
    ] as const)
      w.at(0, 2.7, 0, 0, () => pan(w, x, s));
  });
  const flour = cellsOf('kitchen_sacks');
  b.free(w, () =>
    w.at(0, y, 0, 0, () => {
      const x = walls.west + 0.45;
      for (const [dx, z, size] of [
        [0, -23.05, 0.34],
        [0.05, -22.3, 0.32],
        [0, -21.55, 0.35],
        [0, -20.95, 0.27],
      ] as const)
        sack(w, x + dx, z, size, 0.62 + size * 0.3, size < 0.3 ? 0xa58c62 : 0xc4b28c);
      w.at(x + 0.06, 0, flour.z1 - 0.3, 0, () =>
        w.box(-0.32, 0.42, 0, 0.42, -0.24, 0.24, paint('planks', 0x8d7046), 'rltfk'),
      );
    }),
  );
  b.free(w, () =>
    w.at(0, y, walls.south, Math.PI, () => {
      for (const [x, size, high, open] of [
        [20.55, 0.4, 0.95, false],
        [21.4, 0.38, 0.9, false],
        [23, 0.36, 0.8, true],
      ] as const)
        barrel(w, -x, 0.52, size, high, open);
      w.at(-22.2, 0, 0.5, 0.1, () =>
        w.box(-0.32, 0.32, 0, 0.5, -0.28, 0.28, paint('planks', 0x8d7046), 'rltfk'),
      );
    }),
  );
  torchAt(r, 'hall_east', 'west', -18.4, 2.5, 0.8);
  // Whatever dries hangs from a rack in the warm air before the breast.
  b.on('kitchen_north', w, () =>
    w.at(22, y + 3.5, -23.2, 0, () => {
      w.box(-1.7, 1.7, 0, 0.07, -0.42, -0.35, oakDark, 'rltbfk');
      w.box(-1.7, 1.7, 0, 0.07, 0.35, 0.42, oakDark, 'rltbfk');
      for (const x of [-1.5, 0, 1.5])
        w.box(x - 0.03, x + 0.03, 0, 0.07, -0.42, 0.42, oakDark, 'tbrl');
      for (const s of [-1, 1])
        w.box(s * 1.5 - 0.01, s * 1.5 + 0.01, 0.07, 2.4, -0.01, 0.01, iron, 'rlfk');
      const kinds = ['herbs', 'onions', 'ham', 'herbs', 'onions', 'herbs', 'ham', 'herbs'] as const;
      kinds.forEach((kind, i) => hanging(w, -1.5 + (i * 3) / 7, i % 2 ? 0.38 : -0.38, kind));
    }),
  );
}

// --- the vestibule ----------------------------------------------------------------------------

function vestibule(r: Room): void {
  const { w, b, y, walls } = r;
  const area = { x0: walls.west, x1: walls.east, z0: walls.north, z1: walls.south };
  b.free(w, () => {
    floorOf(w, area, y + SKIN_M, slabs(0x9a8f79, 0x6b6456), {
      x0: -9,
      x1: -1.4,
      z0: -20.4,
      z1: -15.6,
    });
    // „Utři si boty“: nine generations wiped theirs here.
    w.at(-3.7, 0, -11.6, Math.PI / 2, () =>
      carpet(w, 0.55, 1.1, y + SKIN_M + 0.02, 0x6f5a3f, 0x9c8357),
    );
  });
  // A runner up the grand stairs, held by rods of brass.
  b.on('grand_stairs', w, () => {
    treadsOf(GRAND_STAIRS).forEach(({ a, c, y: tread }, i) => {
      const up = tread + 0.012;
      const cloth = paint('plaster', shade(CASTLE_WINE, 0.92 + 0.14 * chance(i)), 'cloth', 0);
      const rim = paint('plaster', 0xb5a47c, 'cloth', 0);
      const strip = (z0: number, z1: number, lift: number, p: Paint) => {
        w.quad([a, up + lift, z1], [c, up + lift, z1], [c, up + lift, z0], [a, up + lift, z0], p);
        const front = c + 0.012 + lift;
        w.quad(
          [front, up - 0.27, z1],
          [front, up - 0.27, z0],
          [front, up + lift, z0],
          [front, up + lift, z1],
          p,
          0.75,
        );
      };
      strip(-18.95, -17.05, 0, cloth);
      w.detail(() => {
        for (const s of [-1, 1]) strip(-18 + s * 0.86 - 0.03, -18 + s * 0.86 + 0.03, 0.005, rim);
        w.box(
          c + 0.01,
          c + 0.035,
          up - 0.2,
          up - 0.17,
          -19.05,
          -16.95,
          paint('plaster', CASTLE_GOLD, 'metal'),
          'rt',
        );
      });
    });
  });
  // Halberds in their rack, one missing.
  const rack = cellsOf('vestibule_halberds');
  hang(r, 'store_east', 'west', (rack.z0 + rack.z1) / 2, 0, () => {
    w.box(-1.4, 1.4, 0, 0.16, 0, 0.55, oakDark, 'rltf');
    for (const up of [0.75, 1.55]) w.box(-1.4, 1.4, up, up + 0.09, 0, 0.16, oakDark, 'rltbf');
    for (let i = 0; i < 9; i++)
      if (i !== 6) halberd(w, -1.2 + i * 0.3, 0.4, 2.5 + 0.08 * chance(i));
  });
  hang(r, 'store_east', 'west', 0, 0, () => {
    shield(w, 13.7, 3.6, 0.42);
    shield(w, 12.3, 3.6, 0.42, 0x4a5a48);
  });
  // Nine pegs for nine cloaks, two of them taken.
  const seat = cellsOf('vestibule_bench');
  hang(r, 'hall_west', 'east', 0, 0, () => {
    w.box(seat.z0 - 0.1, seat.z1 + 0.1, 1.62, 1.76, 0, 0.05, oakDark, 'rltbf');
    for (let i = 0; i < 9; i++) {
      const x = seat.z0 + 0.1 + (i * (seat.z1 - seat.z0 - 0.2)) / 8;
      w.box(x - 0.02, x + 0.02, 1.66, 1.71, 0.05, 0.18, oakWood, 'rltbf');
      if (i !== 2 && i !== 7) continue;
      const cloak = paint('plaster', i === 2 ? 0x5d6a58 : 0x6b4a3c, 'cloth', 0);
      w.quad(
        [x - 0.24, 0.55, 0.2],
        [x + 0.24, 0.55, 0.2],
        [x + 0.06, 1.7, 0.12],
        [x - 0.06, 1.7, 0.12],
        cloak,
        [0.75, 0.75, 1, 1],
      );
      w.quad(
        [x + 0.24, 0.55, 0.2],
        [x + 0.24, 0.55, 0.02],
        [x + 0.06, 1.7, 0.02],
        [x + 0.06, 1.7, 0.12],
        cloak,
        0.7,
      );
      w.quad(
        [x - 0.24, 0.55, 0.02],
        [x - 0.24, 0.55, 0.2],
        [x - 0.06, 1.7, 0.12],
        [x - 0.06, 1.7, 0.02],
        cloak,
        0.7,
      );
    }
  });
  stand(r, walls.east - 0.32, (seat.z0 + seat.z1) / 2, -Math.PI / 2, () => {
    bench(w, 1.5, 0.22);
    // Slippers for guests, in a row.
    w.detail(() => {
      for (let i = 0; i < 5; i++)
        for (const s of [-0.055, 0.055])
          w.box(
            -1.1 + i * 0.5 + s - 0.04,
            -1.1 + i * 0.5 + s + 0.04,
            0,
            0.07,
            -0.02,
            0.2,
            paint('plaster', [0x8c4a3a, 0x5a6b5c, 0x7a6846][i % 3]!, 'cloth', 0),
            'rltf',
          );
    });
  });
  // Under the back of the stairs: what a castle puts away.
  const store = cellsOf('vestibule_store');
  b.free(w, () =>
    w.at(0, y, walls.north, 0, () => {
      w.at(store.x0 + 1.4, 0, 0.45, 0, () => chest(w, 0.72, 0.36, 0.72));
      w.at(store.x0 + 3, 0, 0.4, 0, () => chest(w, 0.55, 0.32, 0.6, 0x5c4a38));
      barrel(w, store.x1 - 0.55, 0.6, 0.36, 0.9);
      sack(w, store.x1 - 1.25, 0.5, 0.28, 0.6);
      w.strut(store.x0 + 2.1, 0, store.x0 + 2.35, 2.9, 0.06, 0.12, 0.06, oakWood, true);
      w.strut(store.x0 + 2.5, 0, store.x0 + 2.75, 2.9, 0.06, 0.12, 0.06, oakWood, true);
      for (let i = 0; i < 9; i++)
        w.box(
          store.x0 + 2.12 + i * 0.027,
          store.x0 + 2.56 + i * 0.027,
          0.25 + i * 0.3,
          0.29 + i * 0.3,
          0.12,
          0.17,
          oakWood,
          'tbf',
        );
    }),
  );
  for (const x of [-6.6, -0.4]) torchAt(r, 'vestibule_north', 'north', x);
  torchAt(r, 'hall_west', 'east', -16, 2.75);
  torchAt(r, 'vestibule_south', 'south', 0.9, 2.3, 0.8);
  torchAt(r, 'store_east', 'west', -10.95, 2.75, 0.8);
  // One hoop over the stairs, where nobody can reach the candles; Lampert does.
  b.hang('vestibule', (own) => own.at(-0.2, y + 5.2, -18, 0.5, () => hoop(own, 0.8, 3.2, 8)));
  b.lamp('vestibule', -0.2, y + 5.2, -18, 1);
}

// --- upstairs ---------------------------------------------------------------------------------

/** A living room nobody lives in: the bed is boards, the shelves are bare, a candle burns because Kunhuta sees to it. */
function chamber(r: Room): void {
  const { w, b, y, walls } = r;
  const area = { x0: walls.west, x1: walls.east, z0: walls.north, z1: walls.south };
  b.on('chamber_floor', w, () => {
    floorOf(w, area, y + SKIN_M, planksOf(0xa07f58));
    w.at(-13.2, 0, -17.9, Math.PI / 2, () =>
      carpet(w, 1.05, 3.1, y + SKIN_M + 0.02, 0x4c584a, 0xb5a47c),
    );
  });
  const sleep = cellsOf('chamber_bed');
  stand(r, (sleep.x0 + sleep.x1) / 2, walls.north + 0.05, 0, () => bed(w, 0.85, 2.35, 'bare'));
  // On the wall: it goes with it, for whoever stands before it.
  hang(r, 'chamber_north', 'north', -12.9, 0, () => bookcase(w, 2.8, 2.2, 0.42, 0.05, 4));
  const desk = cellsOf('chamber_table');
  stand(r, (desk.x0 + desk.x1) / 2, (desk.z0 + desk.z1) / 2 - 0.1, 0, () => {
    table(w, 0.8, 0.42, 0.78, 2);
    candle(w, 0.3, 0.78, 0, 0.18);
    jug(w, -0.4, 0.78, 0.05, 0.08, 0.2, 0x7d8b72);
    stool(w, 0, -0.72);
  });
  b.lamp('chamber', (desk.x0 + desk.x1) / 2 + 0.3, y + 1.15, -11.2, 0.8);
  const box = cellsOf('chamber_chest');
  stand(r, walls.east - 0.42, (box.z0 + box.z1) / 2, -Math.PI / 2, () =>
    chest(w, 0.78, 0.38, 0.75, 0x7a5a3c),
  );
  torchAt(r, 'chamber_east', 'east', -15.3, 2.1, 0.9);
  torchAt(r, 'library_east', 'west', -21.2, 2.1, 0.9);
  beams(r, 'chamber_north', area);
}

/** Posts of oak in the corners and along the wall opposite the light. */
function beams(r: Room, name: string, area: Area): void {
  const { w } = r;
  hang(r, name, 'north', 0, 0, () => {
    const count = 4;
    for (let i = 0; i <= count; i++) {
      const x = area.x0 + ((area.x1 - area.x0) * i) / count;
      w.box(
        Math.max(x - 0.11, area.x0),
        Math.min(x + 0.11, area.x1),
        0,
        4.3,
        0,
        0.1,
        oakWood,
        'rlf',
      );
    }
    w.box(area.x0, area.x1, 4.05, 4.3, 0, 0.13, oakDark, 'tbf');
  });
}

/** Books to the ceiling, a desk in the light of the window, room round the place of the book of service. */
function library(r: Room): void {
  const { w, b, y, walls } = r;
  const area = { x0: walls.west, x1: walls.east, z0: walls.north, z1: walls.south };
  b.on('library_floor', w, () => {
    floorOf(w, area, y + SKIN_M, planksOf(0x8d6d4b));
    w.at(-21.7, 0, -18.4, 0, () => carpet(w, 1.5, 2.2, y + SKIN_M + 0.02, 0x542a35, 0xb08f4c));
  });
  // Along the whole western wall, a ladder on its rail.
  hang(r, 'library_west', 'west', 0, 0, () => {
    w.at(10.5, 0, 0, 0, () => bookcase(w, 14.4, 3.1, 0.42, 0.9, 1));
    w.box(10.5, 24.9, 2.72, 2.78, 0.46, 0.52, paint('plaster', CASTLE_GOLD, 'metal'), 'tbf');
  });
  loose(r, () =>
    against(w, walls, 'west', 0, y, () => {
      for (const s of [0, 0.46])
        w.poly(
          [
            [13 + s, 0, 0.98],
            [13.05 + s, 0, 0.98],
            [13.05 + s, 2.95, 0.5],
            [13 + s, 2.95, 0.5],
          ],
          oakWood,
        );
      for (let i = 0; i < 9; i++) {
        const [up, z] = [0.28 + i * 0.3, 0.98 - (0.28 + i * 0.3) * 0.163];
        w.box(13.03, 13.48, up, up + 0.035, z - 0.025, z + 0.015, oakDark, 'tbf');
      }
    }),
  );
  hang(r, 'library_north', 'north', 0, 0, () => {
    w.at(walls.west + 0.5, 0, 0, 0, () => bookcase(w, 1.45, 3.1, 0.42, 0.86, 2));
    w.at(-19.45, 0, 0, 0, () => bookcase(w, 1.75, 3.1, 0.42, 0.88, 3));
  });
  hang(r, 'library_east', 'east', 0, 0, () =>
    w.at(-15.4, 0, 0, 0, () => bookcase(w, 4.2, 3.1, 0.42, 0.9, 5)),
  );
  // Low ones under the windows, with things on top.
  stand(r, walls.east - 0.55, walls.south, Math.PI, () => {
    bookcase(w, 6.9, 0.92, 0.42, 0.8, 6);
    candlestick(w, 2.4, 1.02, 0.24);
    jug(w, 4.6, 1.02, 0.24, 0.1, 0.28, 0x7d8b72);
    globe(w, 5.6, 1.02, 0.24);
  });
  b.lamp('library', walls.east - 2.95, y + 1.5, walls.south - 0.4, 0.9);
  const desk = cellsOf('library_desk');
  stand(r, (desk.x0 + desk.x1) / 2, (desk.z0 + desk.z1) / 2, 0, () => {
    table(w, 1.35, 0.5, 0.8, 2);
    w.detail(() => {
      const page = paint('plaster', 0xe4d5ae);
      w.quad(
        [-0.75, 0.812, 0.32],
        [0.05, 0.812, 0.36],
        [0.08, 0.812, -0.28],
        [-0.72, 0.812, -0.32],
        page,
      );
      w.box(0.35, 0.68, 0.8, 0.86, -0.2, 0.24, paint('plaster', 0x7c3a2c), 'rltfk');
      w.box(0.38, 0.64, 0.86, 0.9, -0.16, 0.18, paint('plaster', 0x35506e), 'rltfk');
      w.at(0.95, 0.8, -0.2, 0, () =>
        w.revolve(
          [
            [0.045, 0],
            [0.05, 0.05],
            [0.02, 0.07],
          ],
          7,
          paint('plaster', 0x2a2a30),
        ),
      );
    });
    candle(w, 1.12, 0.8, 0.15, 0.2);
    stool(w, -0.1, 0.62);
  });
  b.lamp('library', (desk.x0 + desk.x1) / 2 + 1.1, y + 1.2, -13.9, 0.9);
  torchAt(r, 'library_east', 'east', -20.6, 2.3, 0.9);
}

function globe(w: KitWriter, x: number, y: number, z: number): void {
  w.detail(() =>
    w.at(x, y, z, 0, () => {
      w.revolve(
        [
          [0.13, 0],
          [0.03, 0.05],
          [0.03, 0.12],
        ],
        8,
        oakDark,
      );
      w.revolve(
        [
          [0, 0.1],
          [0.12, 0.15],
          [0.17, 0.27],
          [0.12, 0.39],
          [0, 0.44],
        ],
        12,
        paint('plaster', 0x8aa08e),
      );
      w.revolve(
        [
          [0.185, 0.25],
          [0.2, 0.27],
          [0.185, 0.29],
        ],
        14,
        paint('plaster', CASTLE_GOLD, 'metal'),
      );
    }),
  );
}

// --- the bunk room ----------------------------------------------------------------------------

/** Six beds; five are made as if somebody came to look, the sixth is Lampert's. */
function bunkRoom(r: Room): void {
  const { w, b, y, walls } = r;
  const area = { x0: walls.west, x1: walls.east, z0: walls.north, z1: walls.south };
  b.free(w, () => floorOf(w, area, y + SKIN_M, planksOf(0x94734e)));
  const wool = [0x6b4a3c, 0x4a5a48, 0x51607a, 0x7a6a3c, 0x6d3f4b] as const;
  for (let i = 1; i <= 5; i++) {
    const cells = cellsOf(`bunk_${i}`);
    stand(r, walls.west + 0.03, (cells.z0 + cells.z1) / 2, Math.PI / 2, () =>
      bed(w, 0.5, 2.12, 'made', wool[i - 1]),
    );
    // A peg with a cap over each, a small chest at the foot of two.
    hang(r, 'bunk_west', 'west', (cells.z0 + cells.z1) / 2, 0, () => {
      w.box(-0.4, 0.4, 1.62, 1.7, 0, 0.04, oakDark, 'rltbf');
      for (const x of [-0.25, 0.25])
        w.box(x - 0.018, x + 0.018, 1.64, 1.68, 0.04, 0.14, oakWood, 'rltbf');
      if (i % 2) shield(w, 0, 2.2, 0.26, wool[(i + 1) % 5]);
    });
  }
  const last = cellsOf('bunk_6');
  stand(r, walls.east - 0.03, (last.z0 + last.z1) / 2, -Math.PI / 2, () =>
    bed(w, 0.5, 2.12, 'rumpled', 0x5f7a86),
  );
  const board = cellsOf('bunk_table');
  stand(r, (board.x0 + board.x1) / 2, (board.z0 + board.z1) / 2, 0, () => {
    table(w, 0.68, 0.45, 0.74, 2);
    // Somebody plays draughts against himself, and loses.
    w.box(-0.24, 0.24, 0.74, 0.765, -0.24, 0.24, paint('planks', 0xb08d5c), 'rltfk');
    w.detail(() => {
      for (let i = 0; i < 32; i++) {
        const [cx, cz] = [
          ((i % 4) * 2 + (Math.floor(i / 4) % 2)) * 0.056 - 0.196,
          Math.floor(i / 4) * 0.056 - 0.196,
        ];
        w.quad(
          [cx - 0.028, 0.767, cz + 0.028],
          [cx + 0.028, 0.767, cz + 0.028],
          [cx + 0.028, 0.767, cz - 0.028],
          [cx - 0.028, 0.767, cz - 0.028],
          oakDark,
        );
        if (chance(i, 5) > 0.35) continue;
        w.box(
          cx - 0.018,
          cx + 0.018,
          0.767,
          0.785,
          cz - 0.018,
          cz + 0.018,
          paint('plaster', i % 3 ? 0x2c2622 : 0xe2d6ba),
          'rltfk',
        );
      }
    });
    candle(w, 0.46, 0.74, -0.2, 0.12);
    stool(w, 0.1, 0.72);
  });
  b.lamp('bunk_room', (board.x0 + board.x1) / 2 + 0.4, y + 1.1, board.z0 + 0.4, 0.6);
  loose(r, () =>
    w.at(-26.6, 0, 1.6, Math.PI / 2, () =>
      carpet(w, 0.95, 1.7, y + SKIN_M + 0.02, 0x4c4a3a, 0x9c8357),
    ),
  );
  // The stove, still warm.
  const stove = cellsOf('bunk_stove');
  hang(r, 'bunk_north', 'north', (stove.x0 + stove.x1) / 2, 0, () => {
    const tile = paint('brick', 0x7f8f86);
    w.box(-0.62, 0.62, 0, 0.3, 0.05, 1.12, paint('stone', 0x8a8478), 'rltf');
    w.box(-0.55, 0.55, 0.3, 1.45, 0.05, 1.02, tile, 'rlf');
    w.box(-0.62, 0.62, 1.45, 1.56, 0, 1.1, paint('plaster', shade(TRIM_STONE, 0.8)), 'rltbf');
    w.box(-0.38, 0.38, 1.56, 2.1, 0.05, 0.75, tile, 'rltf');
    w.panel(-0.2, 0.2, 0.42, 0.74, 1.03, iron);
    w.decal(-0.13, 0.13, 0.48, 0.66, 1.04, paint('plaster', 0xff7a22, 'ember', 0.1));
  });
  hang(r, 'bunk_north', 'north', (stove.x0 + stove.x1) / 2, 0, () =>
    w.box(-0.16, 0.16, 2.05, 3.2, 0.05, 0.4, paint('plaster', 0x9aa098), 'rlf'),
  );
  b.lamp('bunk_room', (stove.x0 + stove.x1) / 2, y + 0.7, walls.north + 1.5, 0.7);
  torchAt(r, 'bunk_east', 'east', 4, 2.05, 0.9);
  torchAt(r, 'bunk_south', 'south', -30, 2.05, 0.9);
  torchAt(r, 'bunk_north', 'north', -29.6, 2.05, 0.9);
}

const BUILD: Readonly<
  Record<CastleRoomId, readonly [walls: Walls, y: number, build: (r: Room) => void]>
> = {
  vestibule: [{ north: -25.05, south: -10.4, west: -8.6, east: 1.75 }, ROOM, vestibule],
  hall: [{ north: -25.05, south: -10.4, west: 2.25, east: 17.75 }, ROOM, hall],
  kitchen: [{ north: -25.05, south: -10.4, west: 18.25, east: 25.6 }, ROOM, kitchen],
  chamber: [{ north: -25.05, south: -10.4, west: -17.15, east: -9.25 }, WALK, chamber],
  library: [{ north: -25.05, south: -10.4, west: -25.6, east: -17.65 }, WALK, library],
  bunk_room: [{ north: -5.2, south: 8.2, west: -30.8, east: -22.8 }, BUNKS, bunkRoom],
};

export interface FurnishedRoom {
  readonly id: CastleRoomId;
  readonly w: KitWriter;
}

/** Furnishes every room of a castle whose walls stand. */
export function furnish(b: CastleBuilder): FurnishedRoom[] {
  return CASTLE_ROOMS.map(({ id }) => {
    const w = b.room(id);
    const [walls, y, build] = BUILD[id];
    build({ b, w, id, walls, y });
    return { id, w };
  });
}
