/**
 * H1 (docs/milestones/H1.md §4, §7): the walls of the castle Strážov upon the plan of @ronnage/shared (`castle.ts`). Local metres round the
 * middle of the court (x east, z south), y over the court. Everything a character passes is one piece with an id of its own, so that
 * ./castle-cut can take away just that. Walls and gate are the kit of Kotvín (`fortification.ts`), the rest is written here.
 *
 * This is the bare castle: masonry, floors, stairs and roofs. Furniture, fires, windows, banners and the look of every room come on top
 * (`castle-<room>.ts`), never into the plan.
 */
import { CASTLE } from '@ronnage/shared';
import {
  boards,
  CastleBuilder,
  castleRoof,
  castleWall,
  castleWindow,
  chance,
  dressed,
  flags,
  GRAND_STAIRS,
  oak,
  PARAPET_HIGH_M,
  parapet,
  PARAPET_M,
  MERLON_M,
  paving,
  rubble,
  SHINGLES,
  SLATE,
  stone,
  treadsOf,
  trim,
  type Box,
  type Flight,
} from './castle-builder';
import { GATE_SHAPE, type CastlePart, type CastlePiece } from './castle-cut';
import type { RoomLamp, RoomWindow } from './castle-light';
import { barrel, bench, halberd, iron, logs, shield } from './castle-pieces';
import { CASTLE_LINEN, CASTLE_RED, nineLights } from './castle-sign';
import { furnish, type FurnishedRoom } from './castle-rooms';
import { terrace, TERRACE_LANTERNS } from './castle-terrace';
import { castleWard, treeKerb } from './castle-ward';
import { cutSolid } from './cutaway';
import { buildFortification } from './fortification';
import { ivy } from './ivy';
import {
  archBand,
  archFill,
  archPoints,
  archedWall,
  archTunnel,
  bays,
  chimney,
  dormer,
  finial,
  flag,
  paint,
  quoins,
  shade,
  stringCourse,
  timberStorey,
  type GateArms,
  roofLine,
  type KitContext,
  type RoofShape,
} from './kit-parts';
import type { KitWriter, Paint } from './kit-writer';
import { lanternHead, wallLantern } from './lantern';
import { INFILL_TINTS, WOOD_DARK, WOOD_GREY } from './town-palette';
import { TOWN_CUT_M } from './types';

/** Height of the land over the court, metres round its middle. */
type LandUp = (x: number, z: number) => number;

const { x: CX, z: CZ, halfX: HX, halfZ: HZ, walk: WALK, room: ROOM, tower: TOP } = CASTLE;

/** Thickness of a wall of the ring (m). */
const RING_M = 4;
/** Steps that catch the eye against the wall behind them. */
const pale = paint('stone', 0xd2ccbc);
/** Half a bastion of masonry (m): its floor is smaller by the parapet. */
const BASTION_M = 4.3;
/** Masonry reaches this far under the court where the rock falls away outside (m). */
const DEEP_M = 5.5;

const ARMS: GateArms = {
  sign: nineLights,
  shield: CASTLE_RED,
  banners: [CASTLE_RED, 0x4a5a48],
  flags: [0xa83a30, CASTLE_LINEN],
  roof: SHINGLES,
  // The lantern over the bridge is hung by whoever finds the castle inhabited (`gate_lantern` in ./castle-hooks).
  lamps: false,
};

/** So far the wall reaches into the round tower of the gate, its parapet a little farther: no gap stays between flat and round masonry (m). */
const TO_GATE_M = 1.1;
const PARAPET_TO_GATE_M = 1.35;

/** The gatehouse is flat and its towers are round: on both sides, inside and outside, stands masonry in the corner between them. */
function gateCheeks(w: KitWriter, height: number): void {
  const [flat, round, front, deck] = [3.5, 4.35, 1.75, height - 1];
  const p = paint('stone', 0xb6b1a6);
  for (const s of [-1, 1]) {
    const [x0, x1] = [Math.min(s * flat, s * round), Math.max(s * flat, s * round)];
    w.box(x0, x1, -0.9, deck, -front, front, p, 'fk', 0.85);
    w.box(x0, x1, deck - 0.1, height + 0.05, -front - 0.3, front + 0.3, p, 'fktb', 0.95);
  }
}

/**
 * A wall ends flat and the tower beside it is round, so between them one looked down through the castle. The wall goes on into the tower, in the same profile as
 * `townWall` (./fortification), and on its way a door is shut: who keeps the gate keeps the key. Frame of the wall; `side` = the end at the gate.
 */
function toGate(w: KitWriter, side: -1 | 1, half: number, height: number): void {
  const [hd, out] = [RING_M / 2, RING_M / 2 + 0.34];
  const inner = out - 0.42;
  const span = (long: number): [number, number] =>
    side > 0 ? [half - 0.02, half + long] : [-half - long, -half + 0.02];
  const end = side > 0 ? 'r' : 'l';
  const [x0, x1] = span(TO_GATE_M);
  const [p0, p1] = span(PARAPET_TO_GATE_M);
  w.box(x0, x1, -0.9, WALK, -hd, hd, stone, `fk${end}`, 0.95);
  // Battered foot.
  w.quad([x0, -0.9, hd + 0.5], [x1, -0.9, hd + 0.5], [x1, 1.3, hd], [x0, 1.3, hd], rubble, 0.9);
  const cheek: [number, number, number][] = [
    [side > 0 ? x1 : x0, -0.9, hd],
    [side > 0 ? x1 : x0, -0.9, hd + 0.5],
    [side > 0 ? x1 : x0, 1.3, hd],
  ];
  w.poly(side > 0 ? cheek.reverse() : cheek, rubble, 0.8);
  w.quad([p0, WALK, hd], [p1, WALK, hd], [p1, WALK, -hd], [p0, WALK, -hd], paving, 0.85);
  // The parapet and a merlon on it.
  w.box(p0, p1, WALK - 0.2, height - 0.1, inner, out, stone, `fkb${end}`, 0.95);
  w.box(p0, p1, height - 0.1, height - 0.09, inner, out, trim, 't');
  // Behind its end, where the tower curves away.
  const [c0, c1] = span(PARAPET_TO_GATE_M + 0.15);
  w.box(c0, c1, WALK - 0.2, height - 0.1, 1.55, inner + 0.02, stone, 'rltfkb', 0.9);
  const middle = (p0 + p1) / 2;
  w.box(middle - 0.45, middle + 0.45, height - 0.1, height + 0.75, inner, out, stone, 'rltfk');
  w.detail(() => {
    w.box(
      ...([middle - 0.5, middle + 0.5, height + 0.75, height + 0.85] as const),
      ...([inner - 0.05, out + 0.06, trim, 'rltfk'] as const),
    );
    stringCourseBack(w, x0, x1, WALK - 0.12);
    const rail = -RING_M / 2 + 0.14;
    w.box(p0, p1, WALK + 0.82, WALK + 0.92, rail - 0.05, rail + 0.05, oak, 'rltbfk');
    const post = side > 0 ? p1 - 0.4 : p0 + 0.4;
    w.box(post - 0.06, post + 0.06, WALK, WALK + 0.9, rail - 0.06, rail + 0.06, oak, 'rltfk');
  });
  towerDoor(w, side, side > 0 ? half - 0.2 : -half + 0.2);
}

/** The course under the way on the inner side goes on as well. */
function stringCourseBack(w: KitWriter, x0: number, x1: number, y: number): void {
  w.box(x0, x1, y, y + 0.18, -RING_M / 2 - 0.12, -RING_M / 2, paint('plaster', 0xb0aea6), 'tbk');
}

/** A shut oak door with iron bands in a dressed frame, on the round tower: the way on the walls ends here for a reason. `x` = its face. */
function towerDoor(w: KitWriter, side: -1 | 1, x: number): void {
  const deep = 0.9;
  w.at(x, WALK, 0, side > 0 ? -Math.PI / 2 : Math.PI / 2, () => {
    // From here on the door looks along +z.
    w.box(-0.95, 0.95, 0, 2.5, -deep, 0, dressed, 'rltf');
    w.box(-1.05, 1.05, 2.5, 2.66, -deep, 0.08, trim, 'rltbf');
    w.box(-0.6, 0.6, 0.02, 2.05, 0, 0.05, paint('planks', 0x5b4636), 'rltf', 0.85);
    w.detail(() => {
      for (const y of [0.4, 1.6]) w.box(-0.6, 0.6, y, y + 0.1, 0.05, 0.075, iron, 'rltbf');
      w.box(0.38, 0.46, 0.95, 1.12, 0.05, 0.11, iron, 'rltbf');
      for (const s of [-1, 1]) w.box(s * 0.7 - 0.1, s * 0.7 + 0.1, 0, 2.15, 0, 0.09, trim, 'rltf');
      w.box(-0.8, 0.8, 2.05, 2.25, 0, 0.09, trim, 'rltbf');
    });
  });
}

/** Where one steps from the way on the walls inwards, so no rail runs there: the wall, and from where to where along it (metres round the court). */
const WAYS_IN: readonly {
  readonly wall: 'north' | 'east' | 'south';
  readonly from: number;
  readonly to: number;
}[] = [
  // From the heads of both stairs.
  { wall: 'south', from: -17.6, to: -14 },
  { wall: 'south', from: 14, to: 17.6 },
  // Out of the library.
  { wall: 'north', from: -22.6, to: -20.2 },
  // To the stairs round the tower.
  { wall: 'east', from: 9.3, to: 11.3 },
];

/** Pieces of the rail on the inner side of a wall, along its local x. */
function railsOf(wall: {
  readonly x: number;
  readonly z: number;
  readonly rot: number;
  readonly width: number;
}): [number, number][] {
  const { x, z, rot, width } = wall;
  const side =
    Math.abs(Math.sin(rot)) > 0.5 ? (x > 0 ? 'east' : 'west') : z > 0 ? 'south' : 'north';
  const [middle, way] =
    side === 'south' ? [x, 1] : side === 'north' ? [x, -1] : [z, x > 0 ? -1 : 1];
  let rails: [number, number][] = [[-width / 2, width / 2]];
  for (const gap of WAYS_IN) {
    if (gap.wall !== side) continue;
    const [a, c] = [(gap.from - middle) * way, (gap.to - middle) * way].sort((p, q) => p - q) as [
      number,
      number,
    ];
    rails = rails.flatMap(([from, to]): [number, number][] =>
      [
        [from, Math.min(to, a)] as [number, number],
        [Math.max(from, c), to] as [number, number],
      ].filter(([l, h]) => h - l > 0.05),
    );
  }
  return rails;
}

/** The ring: walls of Kotvín with a rail towards the court, and the only gate. */
function ring(b: CastleBuilder): void {
  const piece = (
    model: 'town_wall' | 'town_gate',
    ...[x, z, rot, width, height]: readonly [number, number, number, number, number]
  ) => {
    const id = b.begin(0, { x, z, rot }, model === 'town_wall' ? WALK : undefined);
    const seed = (id * 0.618) % 1;
    const { w, moving } = b;
    buildFortification({
      plan: {
        prop: { model, x: CX + x, z: CZ + z, rot, scale: 1 },
        ...{ id, width, depth: RING_M, height },
        // `hash(2)` decides about a roof over the way (`fortification.ts`): the battlements are open everywhere.
        hash: (salt: number) => (salt === 2 ? 0.9 : (seed + salt * 0.618) % 1),
        ...{ coveredTo: () => 0, onSquare: () => false, early: false },
      },
      ...{ w, moving, far: false, foundation: 0.6, waterDrop: 0, arms: ARMS },
    } as unknown as KitContext);
    const alongX = Math.abs(Math.sin(rot)) < 0.5;
    const [halfX, halfZ] = alongX ? [width / 2, RING_M / 2] : [RING_M / 2, width / 2];
    // The two pieces beside the gate go on into its round towers.
    const gate = model === 'town_wall' && z > 0 && alongX && Math.abs(x) - halfX < 7.1;
    const toEnd = x < 0 ? 1 : -1;
    if (gate) toGate(w, toEnd, width / 2, height);
    if (model === 'town_gate') {
      gateCheeks(w, height);
      const { halfX: wide, halfZ: deep, high: top, openings, parts } = GATE_SHAPE;
      b.hides('gate', { x0: x - wide, x1: x + wide, z0: z - deep, z1: z + deep }, TOWN_CUT_M, top, {
        openings,
        parts: parts.map((part) => ({ ...part, x: x + part.x, z: z + part.z })),
      });
      return;
    }
    const [west, east] = [gate && x > 0 ? TO_GATE_M : 0, gate && x < 0 ? TO_GATE_M : 0];
    const box = { x0: x - halfX - west, x1: x + halfX + east, z0: z - halfZ, z1: z + halfZ };
    // Local metres → round the court, for walls that look north, south, east or west.
    const partAt = (lx: number, lz: number, hx: number, hz: number, yMin: number, yMax: number) => {
      const [c, n] = [Math.round(Math.cos(rot)), Math.round(Math.sin(rot))];
      return {
        ...{ x: x + lx * c + lz * n, z: z - lx * n + lz * c, yMin, yMax },
        ...{ halfX: alongX ? hx : hz, halfZ: alongX ? hz : hx },
      };
    };
    const inner = -RING_M / 2 - 0.25;
    const on = b.hides('mass', box, TOWN_CUT_M, WALK, {
      id,
      // Its two buttresses in the court.
      parts: [-1, 1].map((s) => partAt(s * (width / 2 - 0.55), inner, 0.42, 0.25, 0, WALK - 0.7)),
    });
    b.hides('rim', box, WALK, height + MERLON_M, {
      on,
      // The battlements stand out over the foot.
      parts: [
        partAt(0, RING_M / 2 + 0.2, width / 2, 0.2, WALK - 0.2, height + MERLON_M),
        // At the gate also what `toGate` built: the end of the parapet and the door in its frame.
        ...(gate
          ? [
              partAt(toEnd * (width / 2 + 0.75), 1.97, 0.75, 0.4, WALK, height + MERLON_M),
              partAt(toEnd * (width / 2 + 0.25), 0, 0.47, 1.05, WALK, WALK + 2.7),
            ]
          : []),
      ],
    });
    const rail = -RING_M / 2 + 0.14;
    // A low kerb: the course under the way stands out over it, and one saw into the wall between them.
    w.box(-width / 2, width / 2, WALK, WALK + 0.07, -RING_M / 2 - 0.1, rail + 0.1, trim, 'tf');
    w.detail(() => {
      for (const [from, to] of railsOf({ x, z, rot, width })) {
        const [middle, half] = [(from + to) / 2, (to - from) / 2];
        const posts = bays(half, Math.max(1, Math.round(half))).map((at) => middle + at);
        // A post at both ends of a gap: one sees that the rail stops there on purpose.
        if (from > -width / 2 + 0.01) posts.push(from + 0.06);
        if (to < width / 2 - 0.01) posts.push(to - 0.06);
        for (const at of posts)
          w.box(at - 0.06, at + 0.06, WALK, WALK + 0.9, rail - 0.06, rail + 0.06, oak, 'rltfk');
        w.box(from, to, WALK + 0.82, WALK + 0.92, rail - 0.05, rail + 0.05, oak, 'rltbfk');
      }
    });
  };
  const run = (
    count: number,
    from: number,
    to: number,
    put: (at: number, width: number) => void,
  ) => {
    const width = (to - from) / count;
    for (let i = 0; i < count; i++) put(from + width * (i + 0.5), width);
  };
  const [endX, endZ, high] = [HX - BASTION_M, HZ - BASTION_M, WALK + 1];
  // The fourth stretch of the northern wall is the terrace over the waterfall.
  run(5, -endX, endX, (x, width) =>
    x > 6 && x < 18
      ? terrace(b, x - width / 2, x + width / 2)
      : piece('town_wall', x, -HZ, Math.PI, width, high),
  );
  run(2, -endX, -7, (x, width) => piece('town_wall', x, HZ, 0, width, high));
  run(2, 7, endX, (x, width) => piece('town_wall', x, HZ, 0, width, high));
  run(4, -endZ, endZ, (z, width) => {
    piece('town_wall', HX, z, Math.PI / 2, width, high);
    piece('town_wall', -HX, z, -Math.PI / 2, width, high);
  });
  piece('town_gate', 0, HZ, 0, 8, 9);
}

/** Square bastions on a battered foot; the way on the walls goes over them. */
function bastions(b: CastleBuilder): void {
  const r = BASTION_M;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const [x, z] = [sx * HX, sz * HZ];
      const box = { x0: x - r, x1: x + r, z0: z - r, z1: z + r };
      b.begin();
      const { w } = b;
      // Four sides: battered rubble, dressed corners, slits and a corbelled lip where the land lies below.
      for (const [side, out] of [
        [0, sz > 0],
        [1, sx > 0],
        [2, sz < 0],
        [3, sx < 0],
      ] as const) {
        const yaw = (side * Math.PI) / 2;
        w.at(x + Math.sin(yaw) * r, 0, z + Math.cos(yaw) * r, yaw, () => {
          const [foot, deep] = out ? [1.1, -DEEP_M] : [0.42, -0.4];
          w.quad(
            ...([
              [-r - foot, deep, foot],
              [r + foot, deep, foot],
              [r, 1.2, 0],
              [-r, 1.2, 0],
            ] as const),
            ...([rubble, [0.75, 0.75, 1, 1]] as const),
          );
          w.panel(-r, r, 1.2, WALK, 0, stone, 1, 0.8);
          if (out) for (const end of [-1, 1] as const) quoins(w, r, end, 1.2, WALK, 0xb4aea2);
          stringCourse(w, -r - 0.06, r + 0.06, 1.12, 0.16, 0.08, 0xaba69a);
          if (!out) return;
          w.detail(() => {
            for (const at of [-1.9, 1.9]) slit(w, at, 2.3);
            for (const at of bays(r, 10))
              w.box(at - 0.13, at + 0.13, WALK - 0.62, WALK - 0.08, 0, 0.2, trim, 'rlfb', 0.8);
            w.box(-r - 0.2, r + 0.2, WALK - 0.1, WALK + 0.06, 0, 0.22, trim, 'rltbf');
          });
          if (side % 2 === 1) return;
          ivy(w, { x0: -r + 0.3, x1: -r + 3.4, top: 4.4 }, -2, 4.4, [], (salt) =>
            chance(x + z, salt),
          );
        });
      }
      w.box(box.x0, box.x1, WALK - 0.05, WALK, box.z0, box.z1, paving, 't', 0.9);
      w.at(x, 0, z, 0, () => cutSolid(w, r, -r, r));
      const on = b.hides('mass', box, TOWN_CUT_M, WALK);
      b.begin();
      b.hides('rim', box, WALK, WALK + PARAPET_HIGH_M + MERLON_M, { on });
      // Outwards battlements, inwards a low wall on both sides of the way.
      const outX = sx < 0 ? [box.x0, box.x0 + PARAPET_M] : [box.x1 - PARAPET_M, box.x1];
      const outZ = sz < 0 ? [box.z0, box.z0 + PARAPET_M] : [box.z1 - PARAPET_M, box.z1];
      parapet(b, { x0: outX[0]!, x1: outX[1]!, z0: box.z0, z1: box.z1 }, WALK);
      parapet(b, { x0: box.x0, x1: box.x1, z0: outZ[0]!, z1: outZ[1]! }, WALK);
      const inX = -sx * (r - PARAPET_M / 2);
      const inZ = -sz * (r - PARAPET_M / 2);
      const half = PARAPET_M / 2;
      for (const s of [-1, 1]) {
        const at = s * (r - 1.45);
        const low = (cx: number, cz: number, hx: number, hz: number) =>
          parapet(
            b,
            { x0: x + cx - hx, x1: x + cx + hx, z0: z + cz - hz, z1: z + cz + hz },
            WALK,
            false,
          );
        low(at, inZ, 1.45, half);
        low(inX, at, half, 1.45);
      }
      const corner = r - 0.35;
      w.at(x + sx * corner, WALK, z + sz * corner, 0, () => fireBasket(w));
      const phase = b.pieces.length;
      flag(b.moving, x + sx * (r - 0.2), WALK, z, 5.4, ARMS.flags[sx * sz > 0 ? 1 : 0], phase);
    }
  }
}

function slit(w: KitWriter, x: number, y: number): void {
  w.panel(x - 0.28, x + 0.28, y - 0.2, y + 1.3, 0.03, paint('plaster', 0xb8b4aa));
  w.panel(x - 0.065, x + 0.065, y, y + 1.1, 0.05, paint('plaster', 0x1d1a18));
}

/** An iron basket on a pier over the corner, with dry wood in it; whatever burns there is not of stone (`fire_…` in ./castle-hooks). */
function fireBasket(w: KitWriter): void {
  w.box(-0.36, 0.36, 0, 1.55, -0.36, 0.36, dressed, 'rlfk');
  w.box(-0.44, 0.44, 1.55, 1.7, -0.44, 0.44, trim, 'rltbfk');
  w.detail(() => {
    w.revolve(
      [
        [0.16, 1.7],
        [0.2, 1.8],
        [0.3, 1.84],
      ],
      8,
      iron,
    );
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      w.at(Math.sin(a) * 0.36, 0, Math.cos(a) * 0.36, a, () => {
        w.box(-0.02, 0.02, 1.82, 2.42, -0.08, -0.04, iron, 'rltfk');
      });
    }
    for (const y of [1.98, 2.3]) {
      w.revolve(
        [
          [0.33, y - 0.02],
          [0.335, y + 0.03],
        ],
        8,
        iron,
      );
      w.revolve(
        [
          [0.3, y + 0.03],
          [0.295, y - 0.02],
        ],
        8,
        iron,
      );
    }
    for (const [turn, y] of [
      [0.3, 1.92],
      [1.5, 2.06],
      [2.6, 2.2],
    ] as const)
      w.at(0, y, 0, turn, () =>
        w.box(-0.27, 0.27, -0.06, 0.06, -0.06, 0.06, paint('beam', 0x4b382a)),
      );
  });
}

/** Steps on solid masonry down to `foot`. */
function steps(w: KitWriter, flight: Flight, base: Paint): void {
  const { x0, x1, z0, z1, axis, from, to, foot } = flight;
  treadsOf(flight).forEach(({ a, c, y }, i) => {
    const p = { ...base, tint: shade(base.tint, 0.88 + 0.2 * chance(i, x1)) };
    if (axis === 'x') w.box(a, c, foot, y, z0, z1, p, to > from ? 'tlfk' : 'trfk');
    else w.box(x0, x1, foot, y, a, c, p, to > from ? 'tkrl' : 'tfrl');
  });
}

/** A wall along the long edge of a flight, from `under` to `over` metres over its steps (`under` null = from the ground up). */
function string(
  w: KitWriter,
  flight: Flight,
  edge: number,
  thick: number,
  [under, over]: readonly [number | null, number],
  [side, cap]: readonly [Paint, Paint] = [dressed, trim],
): void {
  const { x0, x1, z0, z1, axis, from, to, foot } = flight;
  const low = (y: number) => (under === null ? foot : y + under);
  const [a, c] = [edge - thick / 2, edge + thick / 2];
  const at = (t: number, across: number, y: number): [number, number, number] =>
    axis === 'x' ? [x0 + (x1 - x0) * t, y, across] : [across, y, z0 + (z1 - z0) * t];
  const face = (across: number, out: boolean) => {
    const corners = [
      at(0, across, low(from)),
      at(1, across, low(to)),
      at(1, across, to + over),
      at(0, across, from + over),
    ];
    const front = axis === 'x' ? out : !out;
    w.poly(front ? corners : corners.reverse(), side);
  };
  face(c, true);
  face(a, false);
  const top = [
    at(0, c, from + over),
    at(1, c, to + over),
    at(1, a, to + over),
    at(0, a, from + over),
  ];
  w.poly(axis === 'x' ? top : top.reverse(), cap);
  for (const [t, y] of [
    [0, from],
    [1, to],
  ] as const) {
    const end = [at(t, a, low(y)), at(t, c, low(y)), at(t, c, y + over), at(t, a, y + over)];
    const front = (axis === 'x') === (t === 0);
    w.poly(front ? end : end.reverse(), side);
  }
}

/** So much of every step looks out over the masonry beside it where a flight is open (m). */
const ENDS_OF_STEPS_M = 0.32;
/** Posts of oak and a rail: one sees the steps from far away, as on the inner side of the walls. */
function handrail(w: KitWriter, flight: Flight, edge: number): void {
  const { x0, x1, from, to } = flight;
  string(w, flight, edge, 0.12, [0.84, 0.95], [oak, oak]);
  string(w, flight, edge, 0.08, [0.42, 0.5], [oak, oak]);
  w.detail(() => {
    for (const at of bays((x1 - x0) / 2, Math.round((x1 - x0) / 1.2))) {
      const x = (x0 + x1) / 2 + at;
      const y = from + ((to - from) * (x - x0)) / (x1 - x0);
      w.box(x - 0.07, x + 0.07, y - 0.4, y + 1, edge - 0.07, edge + 0.07, oak, 'rltfk');
    }
  });
}

/** Steps with the masonry under their edge, and a banister that is a piece of its own. */
function flightOf(
  b: CastleBuilder,
  flight: Flight,
  edges: readonly number[],
  p = stone,
  name = 'stairs',
  open = false,
): void {
  const { x0, x1, z0, z1, axis, from, to, foot } = flight;
  const [low, high] = [Math.min(from, to), Math.max(from, to)];
  const id = b.begin();
  b.name(name);
  steps(b.w, flight, p);
  for (const edge of edges)
    string(b.w, flight, edge, PARAPET_M, [null, open ? -ENDS_OF_STEPS_M : 0]);
  const grow = edges.map((edge) => [edge - PARAPET_M / 2, edge + PARAPET_M / 2]).flat();
  const across = axis === 'x' ? [z0, z1, ...grow] : [x0, x1, ...grow];
  const [a, c] = [Math.min(...across), Math.max(...across)];
  const box = axis === 'x' ? { x0, x1, z0: a, z1: c } : { x0: a, x1: c, z0, z1 };
  const on = b.hides('mass', box, foot < 0 ? TOWN_CUT_M : 0.2, high, {
    id,
    slope: { kind: 'ramp', axis, from, to },
  });
  for (const edge of edges) {
    b.begin();
    if (open) handrail(b.w, flight, edge);
    else string(b.w, flight, edge, PARAPET_M, [0, PARAPET_HIGH_M]);
    const [e, g] = [edge - PARAPET_M / 2, edge + PARAPET_M / 2];
    const rim = axis === 'x' ? { x0, x1, z0: e, z1: g } : { x0: e, x1: g, z0, z1 };
    b.hides('rim', rim, low, high + PARAPET_HIGH_M, {
      on,
      slope: { kind: 'ramp', axis, from: from + PARAPET_HIGH_M, to: to + PARAPET_HIGH_M },
    });
  }
}

/** At the foot of both flights a lantern on a post: whoever looks for the way up finds it, at night too (metres round the court). */
const FOOT_POST_M = 1.9;
const STAIR_LANTERNS = [-26.75, 26.75].map((x) => ({ x, y: FOOT_POST_M + 0.2, z: 23.35 }));

/** Up from the court to the walls, on both sides of the gate. Towards the court they are open, or nobody would take that block for stairs. */
function wallStairs(b: CastleBuilder): void {
  for (const s of [-1, 1]) {
    const [x0, x1] = s < 0 ? [-27, -17.4] : [17.4, 27];
    const flight: Flight = {
      ...{ x0, x1, z0: 23.6, z1: 26, axis: 'x', foot: -0.4 },
      ...(s < 0 ? { from: 0, to: WALK } : { from: WALK, to: 0 }),
    };
    flightOf(b, flight, [23.4], pale, s < 0 ? 'stairs_west' : 'stairs_east', true);
    b.on(s < 0 ? 'stairs_west' : 'stairs_east', b.w, () =>
      b.w.at(0, 0, 23.2, Math.PI, () => {
        // Blind arches under the high end, as under the stairs of the tower. Frame of the side that looks into the court: x runs west.
        for (const [at, width, spring, top] of [
          [19.4, 2.3, 1.9, 3.1],
          [22.3, 1.9, 0.9, 1.8],
        ] as const) {
          const outline = archPoints(width, spring, top, 8);
          archFill(b.w, -s * at, 0.05, 0.02, outline, rubble, false, 0.62);
          archBand(b.w, -s * at, 0.05, outline, 0.26, 0.1, trim);
        }
      }),
    );
    const [lantern] = STAIR_LANTERNS.filter(({ x }) => Math.sign(x) === s);
    b.free(b.w, () => {
      const { x, z } = lantern!;
      // Slim: whoever comes down the steps must not be lost behind it.
      b.w.box(x - 0.16, x + 0.16, -0.3, 0.35, z - 0.16, z + 0.16, dressed, 'rltfk');
      b.w.box(x - 0.06, x + 0.06, 0.35, FOOT_POST_M, z - 0.06, z + 0.06, oak, 'rlfk');
      b.w.detail(() => lanternHead(b.w, x, FOOT_POST_M + 0.05, z, 0.15, 0.34));
    });
    b.begin();
    const [l, r] = s < 0 ? [-17.4, -13.9] : [13.9, 17.4];
    const head = { x0: l, x1: r, z0: 23.2, z1: 26.2 };
    b.w.box(l, r, -0.4, WALK, head.z0, head.z1, stone, 'rltfk');
    const on = b.hides('mass', head, TOWN_CUT_M, WALK);
    b.begin();
    b.hides('rim', head, WALK, WALK + PARAPET_HIGH_M, { on });
    // The bars end in the low wall at the way, not on its outer face.
    const landing: Flight = {
      x0: s < 0 ? l : l + 0.15,
      x1: s < 0 ? r - 0.15 : r,
      z0: 23.2,
      z1: 23.6,
      axis: 'x',
      from: WALK,
      to: WALK,
      foot: 0,
    };
    handrail(b.w, landing, 23.4);
    const end = s < 0 ? { x0: r - 0.3, x1: r } : { x0: l, x1: l + 0.3 };
    parapet(b, { ...end, z0: 23.2, z1: 26 }, WALK, false);
  }
}

/** The tower: a solid body with two flights round it, from the eastern wall along the south side and up the west side. */
function tower(b: CastleBuilder): void {
  const { w } = b;
  const body = { x0: 20.9, x1: 30.4, z0: -0.4, z1: 9.2 };
  const LANDING = 9.4;
  b.begin();
  w.box(body.x0 - 0.3, body.x1 + 0.3, -0.4, 1.2, body.z0 - 0.3, body.z1, rubble, 'rltfk');
  w.box(body.x0, body.x1, 1.2, TOP - 0.6, body.z0, body.z1, dressed, 'rlfk');
  w.box(body.x0 - 0.15, body.x1 + 0.15, TOP - 0.6, TOP, body.z0 - 0.15, body.z1, trim, 'rltbfk');
  w.box(body.x0, body.x1, TOP, TOP + 0.01, body.z0, body.z1, paving, 't');
  // The cap lies where the cut is, at any height (`town-material.ts`).
  w.at((body.x0 + body.x1) / 2, 0, (body.z0 + body.z1) / 2, 0, () =>
    cutSolid(w, (body.x1 - body.x0) / 2, -(body.z1 - body.z0) / 2, (body.z1 - body.z0) / 2),
  );
  towerFaces(w, body);
  // With its corner stones and corbels.
  const stout = {
    ...{ x0: body.x0 - 0.17, x1: body.x1 + 0.17, z0: body.z0 - 0.17, z1: body.z1 + 0.05 },
  };
  const on = b.hides('mass', stout, TOWN_CUT_M, TOP);
  // Battlements round the top; open in the north-west, where the stairs come in.
  const p = PARAPET_M;
  b.begin();
  b.hides('rim', body, TOP, TOP + PARAPET_HIGH_M + MERLON_M, { on });
  parapet(b, { x0: body.x0, x1: body.x1, z0: body.z0, z1: body.z0 + p }, TOP);
  parapet(b, { x0: body.x1 - p, x1: body.x1, z0: body.z0, z1: body.z1 }, TOP);
  parapet(b, { x0: body.x0, x1: body.x1, z0: body.z1 - p, z1: body.z1 }, TOP);
  parapet(b, { x0: body.x0, x1: body.x0 + p, z0: 1.7, z1: body.z1 }, TOP);
  w.at(body.x1 - 0.42, TOP + PARAPET_HIGH_M + 0.07, body.z0 + 2.4, 0, () => ravensNest(w));
  // Pepper pots on three corners; at the fourth the stairs come in.
  for (const [x, z] of [
    [body.x1 - 0.1, body.z0 + 0.1],
    [body.x1 - 0.1, body.z1 - 0.1],
    [body.x0 + 0.1, body.z1 - 0.1],
  ] as const) {
    b.begin();
    w.at(x, TOP, z, 0, () => pepperPot(w));
    const r = 0.95;
    b.hides('rim', { x0: x - r, x1: x + r, z0: z - r, z1: z + r }, TOP - 1.6, TOP + 5.6, { on });
  }
  flag(b.moving, body.x1 - 0.1, TOP + 5.3, body.z1 - 0.1, 2.6, CASTLE_RED, 2);

  // From the wall over the court to the foot of the first flight.
  const [south, back] = [11.6, body.z1];
  const start = { x0: 30.4, x1: 32.2, z0: 9, z1: south };
  b.begin();
  w.box(start.x0, start.x1, WALK - 0.5, WALK, back, 11.3, stone, 'tbfk');
  const step = b.hides('floor', start, WALK - 0.5, WALK);
  b.begin();
  b.hides('rim', start, WALK, WALK + PARAPET_HIGH_M, { on: step });
  parapet(b, { x0: 30.6, x1: 32.2, z0: 11.2, z1: south }, WALK, false);
  parapet(b, { x0: 30.4, x1: 32.2, z0: 9, z1: 9.4 }, WALK, false);

  const low = { x0: 20.9, x1: 30.6, z0: back, z1: 11.3, foot: -0.4 };
  flightOf(b, { ...low, axis: 'x', from: LANDING, to: WALK }, [south - 0.2], stone, 'tower_south');
  w.box(30.6, 30.65, -0.4, WALK, back, south, stone, 'r');

  // The corner between the flights.
  const corner = { x0: 18.4, x1: 20.9, z0: 9.5, z1: south };
  b.begin();
  b.name('tower_corner');
  w.box(corner.x0, corner.x1, -0.4, LANDING, corner.z0, corner.z1, stone, 'rltfk');
  const landing = b.hides('mass', corner, TOWN_CUT_M, LANDING);
  b.begin();
  b.hides('rim', corner, LANDING, LANDING + PARAPET_HIGH_M, { on: landing });
  parapet(b, { x0: 18.4, x1: 20.9, z0: 11.2, z1: south }, LANDING, false);
  parapet(b, { x0: 18.4, x1: 18.8, z0: 9.5, z1: south }, LANDING, false);

  const west = { x0: 18.8, x1: body.x0, z0: 1.6, z1: 9.5, foot: -0.4 };
  flightOf(b, { ...west, axis: 'z', from: TOP, to: LANDING }, [18.6], stone, 'tower_west');
  underStairs(b, south, west.x0 - 0.4);
  // Its head, and in over the threshold.
  const head = { x0: 18.4, x1: 20.95, z0: -0.1, z1: 1.6 };
  b.begin();
  w.box(head.x0, head.x1, -0.4, TOP, head.z0, head.z1, stone, 'rltfk');
  const top = b.hides('mass', head, TOWN_CUT_M, TOP);
  b.begin();
  b.hides('rim', head, TOP, TOP + PARAPET_HIGH_M, { on: top });
  parapet(b, { x0: 18.4, x1: 20.9, z0: -0.1, z1: 0.3 }, TOP, false);
  parapet(b, { x0: 18.4, x1: 18.8, z0: 0.3, z1: 1.6 }, TOP, false);
}

/** Dressed corners, courses, windows and ivy on the four sides of the tower; on the south and west the stairs climb past them. */
function towerFaces(w: KitWriter, body: Box): void {
  const [hx, hz] = [(body.x1 - body.x0) / 2, (body.z1 - body.z0) / 2];
  const [mx, mz] = [(body.x0 + body.x1) / 2, (body.z0 + body.z1) / 2];
  for (const side of [0, 1, 2, 3]) {
    const yaw = (side * Math.PI) / 2;
    const [half, out] = side % 2 === 0 ? [hx, hz] : [hz, hx];
    w.at(mx + Math.sin(yaw) * out, 0, mz + Math.cos(yaw) * out, yaw, () => {
      const steep = side === 0 || side === 3;
      for (const end of [-1, 1] as const) quoins(w, half, end, 1.2, TOP - 0.7, 0xb8b2a6);
      if (steep) return;
      for (const y of [5.1, 9.2]) stringCourse(w, -half - 0.05, half + 0.05, y, 0.2, 0.1, 0xb4aea2);
      const look = { width: 0.8, high: 1.7, pointed: true, light: 0.9, at: 0 };
      castleWindow(w, side === 1 ? 1.6 : -1.8, { ...look, sill: 6.2 }, 0.9);
      // Somebody left a light up there. Nobody knows who: Lampert.
      castleWindow(w, side === 1 ? -1.6 : 1.8, { ...look, sill: 10 }, side === 1 ? 0.9 : 0.04);
      w.detail(() => {
        slit(w, side === 1 ? -1.9 : 2.4, 2.4);
        for (const at of bays(half, 9))
          w.box(at - 0.15, at + 0.15, TOP - 1.25, TOP - 0.6, 0, 0.17, trim, 'rlfb', 0.75);
      });
      if (side === 2)
        ivy(w, { x0: -hx + 0.2, x1: hx - 3.6, top: 8.6 }, 0, 8.6, [], (salt) => chance(7, salt));
    });
  }
}

/** Blind arches in the masonry under the two flights, so it reads as built and not as a block. */
function underStairs(b: CastleBuilder, south: number, west: number): void {
  const { w } = b;
  const arch = (x: number, width: number, spring: number, top: number) => {
    const outline = archPoints(width, spring, top, 8);
    archFill(w, x, 0.1, 0.02, outline, rubble, false, 0.62);
    archBand(w, x, 0.1, outline, 0.34, 0.13, trim);
  };
  b.on('tower_south', w, () =>
    w.at(0, 0, south, 0, () => {
      arch(27.5, 2.9, 1.7, 3.1);
      arch(22.9, 3.1, 3.4, 5);
      w.box(20.9, 30.6, -0.4, 0.5, 0, 0.1, rubble, 'rltf');
    }),
  );
  // Of the corner between the flights: it gives way by itself.
  b.on('tower_corner', w, () =>
    w.at(0, 0, south, 0, () => {
      w.box(18.4, 20.9, -0.4, 0.5, 0, 0.1, rubble, 'rltf');
      w.detail(() => slit(w, 19.6, 3.2));
      ivy(w, { x0: 18.5, x1: 20.9, top: 6.4 }, 0, 6.4, [], (salt) => chance(17, salt));
    }),
  );
  b.on('tower_west', w, () =>
    w.at(west, 0, 0, -Math.PI / 2, () => {
      arch(3.6, 3, 4, 5.6);
      arch(7.9, 3, 4, 5.6);
      w.box(-0.1, 11.6, -0.4, 0.5, 0, 0.1, rubble, 'rltf');
      w.detail(() => {
        for (const x of [2.2, 5.75]) slit(w, x, 7.1);
      });
    }),
  );
}

/** What gathers along the walls of a court in thirty years: wood, barrels, a rack of spears, two benches by the gate. All of it stands where the plan is closed. */
function courtGoods(b: CastleBuilder): void {
  const { w } = b;
  const along = (side: 'west' | 'east' | 'south', at: number, draw: () => void) =>
    b.free(w, () => {
      if (side === 'south') w.at(at, 0, HZ - RING_M / 2, Math.PI, draw);
      else
        w.at(
          side === 'west' ? 2 - HX : HX - 2,
          0,
          at,
          side === 'west' ? Math.PI / 2 : -Math.PI / 2,
          draw,
        );
    });
  along('east', -19.4, () => logs(w, 1.5, 0.5, 6));
  along('east', -14.6, () => {
    for (const [x, high] of [
      [-0.75, 0.8],
      [0, 0.95],
      [0.7, 0.75],
    ] as const)
      barrel(w, x, 0.3, 0.27, high, high < 0.78);
  });
  along('east', -7.5, () => {
    for (const up of [0.7, 1.3]) w.box(-1.2, 1.2, up, up + 0.09, 0, 0.1, oak, 'rltbf');
    for (let i = 0; i < 6; i++) halberd(w, -1 + i * 0.4, 0.42, 2.3);
  });
  along('west', 14.4, () => logs(w, 1.9, 0.5, 5));
  along('west', 19.2, () => {
    for (const x of [-0.5, 0.15]) barrel(w, x, 0.3, 0.27, 0.85);
    w.strut(1, 0, 1.35, 3.6, 0.06, 0.28, 0.06, oak, true);
    w.strut(1.42, 0, 1.77, 3.6, 0.06, 0.28, 0.06, oak, true);
    for (let i = 0; i < 11; i++)
      w.box(
        1.04 + i * 0.031,
        1.44 + i * 0.031,
        0.3 + i * 0.3,
        0.34 + i * 0.3,
        0.29,
        0.33,
        oak,
        'tbf',
      );
  });
  along('west', -12.6, () => {
    for (const x of [-0.6, 0, 0.6]) barrel(w, x, 0.3, 0.27, 0.8, x === 0);
  });
  for (const x of [-10.6, 10.6])
    along('south', x, () => w.at(0, 0, 0.3, 0, () => bench(w, 1.1, 0.2)));
}

/** A little round turret hanging on a corner, y = 0 is the floor of the tower. */
function pepperPot(w: KitWriter): void {
  const r = 0.82;
  w.revolve(
    [
      [0.1, -1.7],
      [0.5, -0.9],
      [r, -0.35],
      [r + 0.08, -0.25],
      [r, -0.12],
      [r, 2.35],
      [r + 0.12, 2.45],
      [r + 0.12, 2.6],
    ],
    12,
    (k) => (k === 3 || k > 5 ? trim : dressed),
    {
      ao: (k, top) => (k < 2 ? (top ? 0.75 : 0.5) : 1),
    },
  );
  w.revolve(
    [
      [r + 0.32, 2.5],
      [r * 0.7, 3.4],
      [0, 5.5],
    ],
    12,
    paint('slate', SLATE.tint),
  );
  w.revolve(
    [
      [r * 0.7, 2.46],
      [r + 0.32, 2.5],
    ],
    12,
    oak,
    { ao: () => 0.4 },
  );
  w.detail(() => {
    for (const a of [0.4, 2, 3.6, 5.2])
      w.at(Math.sin(a) * r, 0, Math.cos(a) * r, a, () =>
        w.panel(-0.07, 0.07, 0.75, 1.75, 0.03, paint('plaster', 0x1d1a18)),
      );
  });
  finial(w, 0, 5.35, 0, 0.8);
}

/** Twigs, a feather and room for whatever shines, on a merlon of the tower. */
function ravensNest(w: KitWriter): void {
  w.detail(() => {
    const twigs = paint('beam', 0x4a3b2c);
    w.revolve(
      [
        [0.2, 0],
        [0.42, 0.12],
        [0.36, 0.26],
        [0.24, 0.12],
        [0, 0.1],
      ],
      9,
      twigs,
      { facets: true },
    );
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      w.at(
        Math.sin(a) * 0.33,
        0.12 + 0.1 * chance(i),
        Math.cos(a) * 0.33,
        a + 1.2 + chance(i, 2),
        () =>
          w.box(
            -0.34,
            0.34,
            0,
            0.022,
            -0.012,
            0.012,
            i % 3 ? twigs : paint('beam', 0x6d5a44),
            'tfk',
          ),
      );
    }
  });
}

/** The piers of the bridge stand on the bed of the moat (m under the court). */
const IN_WATER_M = -CASTLE.moat + 0.3;

/** Worn slabs between the deck and the trodden way. */
const threshold = paint('plaster', 0x99917f);
/** The abutment on the side of the ward reaches this deep (m under the court): under the bank, whatever lies in the moat. */
const ABUTMENT_M = 6.5;

/** A slab lies so much over the land: the feet follow the land and never sink into what is drawn (m). */
const SLAB_M = 0.04;
/** Slabs before the end of the bridge, bedded into the bank as it lies there: `landUp` = its height over the court. */
function apron(w: KitWriter, z0: number, half: number, landUp: LandUp): void {
  const [rows, columns, deep] = [2, 5, 0.65];
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const wide = (2 * half) / columns;
      const [a, c] = [-half + wide * column + 0.015, -half + wide * (column + 1) - 0.015];
      // Its own length: nobody cut them alike.
      const [n, f] = [
        z0 + deep * row,
        z0 + deep * (row + 1) - 0.02 - 0.12 * row * chance(column, 3),
      ];
      const up = (x: number, z: number): [number, number, number] => [x, landUp(x, z) + SLAB_M, z];
      const down = ([x, y, z]: [number, number, number]): [number, number, number] => [
        x,
        y - 0.3,
        z,
      ];
      const [nw, ne, fe, fw] = [up(a, n), up(c, n), up(c, f), up(a, f)];
      const p = { ...threshold, tint: shade(threshold.tint, 0.88 + 0.2 * chance(column, row)) };
      w.quad(fw, fe, ne, nw, p);
      w.quad(down(fw), down(fe), fe, fw, p, 0.7);
      w.quad(down(fe), down(ne), ne, fe, p, 0.7);
      w.quad(down(nw), down(fw), fw, nw, p, 0.7);
    }
}

/** The bridge over the moat: a sloping deck on two arches, tied into the gate and into the bank. */
function bridge(b: CastleBuilder, landUp: LandUp): void {
  const { w } = b;
  const [z0, z1, half] = [30.4, 47.2, 2.3];
  const down = (z: number) => (-1.3 * (z - z0)) / (z1 - z0);
  const wide = half + PARAPET_M;
  b.begin();
  w.quad(
    [-half, down(z1), z1],
    [half, down(z1), z1],
    [half, down(z0), z0],
    [-half, down(z0), z0],
    paving,
  );
  const outline = archPoints(5.2, 2.2, 4.1, 8);
  const middle = (z0 + z1) / 2 - 0.6;
  const [near, far] = [29.8, z1];
  for (const s of [-1, 1]) {
    // Frame of the side: x along the bridge, to the ward on the west and to the gate on the east.
    w.at(s * wide, 0, middle, (s * Math.PI) / 2, () => {
      const arches = [-3.6, 3.6].map((x) => ({ x, outline }));
      const ends = [s * (middle - near), s * (middle - far)].sort((p, q) => p - q);
      archedWall(w, ends[0]!, ends[1]!, -IN_WATER_M, -1.2, 0, arches, stone);
      // The deck slopes and the wall under it does not: between them stands masonry, a finger behind both faces.
      w.box(ends[0]!, ends[1]!, -1.7, -1.25, -0.3, -0.03, stone, 'f');
      const [high, low] = [s * (middle - near), s * (middle - 42.4)];
      const strip = [
        [high, -1.3, -0.03],
        [low, -1.3, -0.03],
        [low, down(42.4) - 0.2, -0.03],
        [high, -0.1, -0.03],
      ] as [number, number, number][];
      w.poly(s > 0 ? strip.reverse() : strip, stone);
    });
    const flight: Flight = {
      x0: -half,
      x1: half,
      z0,
      // It ends inside of the pillar.
      z1: z1 - 0.45,
      axis: 'z',
      from: 0,
      to: down(z1 - 0.45),
      foot: -1.6,
    };
    string(w, flight, s * (half + PARAPET_M / 2), PARAPET_M, [-0.3, PARAPET_HIGH_M]);
    // On into the pier of the gate.
    const edge = s * (half + PARAPET_M / 2);
    w.box(edge - 0.2, edge + 0.2, -0.3, PARAPET_HIGH_M, 29.76, z0, dressed, 'rltfk');
  }
  // The end at the ward: a wall under the deck down into the bank, or one looked under the bridge from the road. Its upper edge is the one step down.
  w.box(-wide, wide, -ABUTMENT_M, down(z1), z1 - 1.6, z1, stone, 'rlfk');
  w.box(-half, half, down(z1) - 0.13, down(z1), z1, z1 + 0.04, threshold, 'rltbf');
  apron(w, z1, half, landUp);
  for (const z of [-3.6, 3.6])
    w.at(0, 0, middle, Math.PI / 2, () =>
      archTunnel(w, z, -IN_WATER_M, outline, -wide, wide, stone),
    );
  // Pillars with a ball at the far end, and cutwaters under the parapet.
  w.detail(() => {
    for (const s of [-1, 1]) {
      // A little outwards: nobody walks through its corner.
      const x = s * (half + PARAPET_M / 2 + 0.16);
      w.at(x, down(z1), z1 - 0.45, 0, () => {
        w.box(-0.32, 0.32, -1.6, 1.25, -0.32, 0.32, dressed, 'rlfk');
        w.box(-0.4, 0.4, 1.25, 1.38, -0.4, 0.4, trim, 'rltbfk');
        w.revolve(
          [
            [0.12, 1.38],
            [0.26, 1.56],
            [0.2, 1.78],
            [0, 1.88],
          ],
          9,
          dressed,
        );
      });
      w.at(s * wide, 0, middle, (s * Math.PI) / 2, () => {
        const boss = { at: 0, sill: -2.2, width: 0.1, high: 0.1, light: 1 };
        for (const x of [-7.2, 0, 7.2].filter((at) => at < 7.5))
          w.box(x - 0.42, x + 0.42, -IN_WATER_M, boss.sill + 0.6, 0, 0.42, rubble, 'rltf');
      });
    }
  });
}

const PLATE = 9.4;
const [NORTH, SOUTH] = [-25.4, -10];
/** The storey of the family: oak frame over the masonry of the ground. */
const infill = paint('plaster', INFILL_TINTS[1]);
/** Inside: warm stone below, lime in the living rooms. */
const hallStone = paint('stone', 0xa08d70);
const warmLime = paint('plaster', 0xcfbd98);
const libraryLime = paint('plaster', 0xa09a75);
const kitchenLime = paint('plaster', 0xd2c3a2);
const lancet = { width: 1.15, sill: 2.7, high: 4.3, light: 0.03, pointed: true } as const;
const small = { width: 0.9, sill: 1.5, high: 1.35, light: 0.02 } as const;
const upstairs = { width: 1.05, sill: 1.15, high: 1.9, light: 0.95 } as const;

/** The palace: hall and kitchen on the ground, two rooms at the height of the walls, the grand stairs between them. */
function palace(b: CastleBuilder): void {
  const { w } = b;
  const [north, south] = [NORTH, SOUTH];
  const ground = { base: ROOM, high: PLATE - ROOM, foot: 0.8 };
  const upper = { base: WALK, high: PLATE - WALK };
  const front = { thick: 0.8 };
  const floor = (x0: number, x1: number, y: number, p: Paint) => {
    b.begin(y);
    w.quad([x0, 0, south], [x1, 0, south], [x1, 0, north], [x0, 0, north], p, 0.8);
    if (y !== WALK) return;
    b.name(`${x0 < -17.4 ? 'library' : 'chamber'}_floor`, y);
    const on = b.hides('floor', { x0, x1, z0: north, z1: south }, -0.1, 0.1, { base: y });
    // Its furniture goes by itself, for whoever stands behind it down in the court or out on the wall.
    b.begin(y);
    b.name(`${x0 < -17.4 ? 'library' : 'chamber'}_things`, y);
    b.hides('things', { x0, x1, z0: north, z1: south }, 0.1, 3.2, { base: y, on });
  };
  floor(-9, 2, ROOM, flags);
  floor(2, 18, ROOM, flags);
  floor(18, 26, ROOM, paint('brick', 0xb08a72));
  floor(-17.4, -9, WALK, boards);
  floor(-26, -17.4, WALK, boards);
  // Thresholds in the court.
  b.begin();
  for (const [x, half] of [
    [-3.7, 1.5],
    [10, 1.6],
  ] as const) {
    w.box(x - half, x + half, -0.2, 0.2, south, -8.4, trim, 'rltf');
    w.box(x - half - 0.12, x + half + 0.12, -0.2, 0.08, south, -8.3, dressed, 'rltf');
  }
  // South: one wall per room, so only the one before the character sinks.
  castleWall(b, -9, south, 2, south, {
    ...{ ...front, ...ground, doors: [[-3.7, 2.6, 3]], inner: hallStone, name: 'vestibule_south' },
    rooms: { inner: 'vestibule' },
    windows: [
      { ...lancet, at: -7.4, width: 0.8, sill: 2.9, high: 2.6, light: 0.5 },
      { ...lancet, at: 0.1, width: 0.8, sill: 2.9, high: 2.6, light: 0.5 },
    ],
  });
  castleWall(b, 2, south, 18, south, {
    ...{ ...front, ...ground, doors: [[10, 2.8, 3.4]], inner: hallStone, name: 'hall_south' },
    rooms: { inner: 'hall' },
    windows: [4.1, 6.7, 13.3, 15.9].map((at) => ({ ...lancet, at })),
  });
  castleWall(b, 18, south, 26, south, {
    ...{ ...front, ...ground, inner: kitchenLime, name: 'kitchen_south' },
    rooms: { inner: 'kitchen' },
    windows: [20.3, 23.7].map((at) => ({ ...small, at })),
  });
  castleWall(b, -17.4, south, -9, south, {
    ...{ ...front, ...upper, outer: infill, inner: warmLime, name: 'chamber_south' },
    rooms: { inner: 'chamber' },
    windows: [-15.2, -11.3].map((at) => ({ ...upstairs, at })),
  });
  castleWall(b, -26, south, -17.4, south, {
    ...{ ...front, ...upper, outer: infill, inner: libraryLime, name: 'library_south' },
    rooms: { inner: 'library' },
    windows: [-23.8, -19.6].map((at) => ({ ...upstairs, at })),
  });
  // The closed storey under the two upper rooms never opens for them.
  const closed = {
    thick: 0.8,
    base: 0,
    high: WALK,
    inner: stone,
    foot: 0.4,
    kind: 'mass',
  } as const;
  castleWall(b, -26, south, -9, south, { ...closed, name: 'store_south' });
  castleWall(b, -26, north, -26, south, { ...closed, name: 'store_west' });
  castleWall(b, -9, north, -9, south, {
    ...{ ...closed, outer: hallStone, name: 'store_east' },
    rooms: { outer: 'vestibule' },
  });
  // North, towards the way on the walls.
  const back = { thick: 0.7, inner: stone };
  const hall = { ...back, ...ground, outer: hallStone };
  castleWall(b, -9, north, 2, north, {
    ...{ ...hall, name: 'vestibule_north', rooms: { outer: 'vestibule' } },
    windows: [{ ...upstairs, at: -3.5, width: 1.3, sill: 6, high: 1.9, light: 0.5 }],
  });
  castleWall(b, 2, north, 18, north, { ...hall, name: 'hall_north', rooms: { outer: 'hall' } });
  castleWall(b, 18, north, 26, north, {
    ...{ ...hall, outer: kitchenLime, name: 'kitchen_north', rooms: { outer: 'kitchen' } },
  });
  castleWall(b, -17.4, north, -9, north, {
    ...{ ...back, ...upper, outer: warmLime, name: 'chamber_north', rooms: { outer: 'chamber' } },
  });
  castleWall(b, -26, north, -17.4, north, {
    ...{ ...back, ...upper, outer: libraryLime, doors: [[-21.4, 2.2, 2.6]] },
    ...{ name: 'library_north', rooms: { outer: 'library' } },
  });
  // Ends and partitions.
  castleWall(b, 26, north, 26, south, {
    ...{ ...front, ...ground, inner: kitchenLime, name: 'kitchen_east' },
    rooms: { inner: 'kitchen' },
    windows: [{ ...small, at: -15.5 }],
  });
  castleWall(b, -26, north, -26, south, {
    ...{ ...front, ...upper, outer: libraryLime, inner: infill, name: 'library_west' },
    rooms: { outer: 'library' },
  });
  const inside = { thick: 0.5 };
  castleWall(b, 2, north, 2, south, {
    ...{ ...inside, ...ground, outer: hallStone, inner: hallStone, name: 'hall_west' },
    ...{ doors: [[-13.3, 2.6, 2.8]], rooms: { outer: 'hall', inner: 'vestibule' } },
  });
  castleWall(b, 18, north, 18, south, {
    ...{ ...inside, ...ground, outer: kitchenLime, inner: hallStone, name: 'hall_east' },
    ...{ doors: [[-13.4, 2.4, 2.7]], rooms: { outer: 'kitchen', inner: 'hall' } },
  });
  castleWall(b, -9, north, -9, south, {
    ...{ ...inside, ...upper, outer: hallStone, inner: warmLime, name: 'chamber_east' },
    ...{ doors: [[-18, 3.6, 2.8]], rooms: { outer: 'vestibule', inner: 'chamber' } },
  });
  castleWall(b, -17.4, north, -17.4, south, {
    ...{ ...inside, ...upper, outer: warmLime, inner: libraryLime, name: 'library_east' },
    ...{ doors: [[-18, 2.4, 2.6]], rooms: { outer: 'chamber', inner: 'library' } },
  });
  palaceCorners(b);
  // The grand stairs, and the way out of the library over the wall.
  flightOf(b, GRAND_STAIRS, [-20.2, -15.8], trim, 'grand_stairs');
  b.begin();
  w.box(-22.5, -20.3, WALK - 0.3, WALK + 0.01, -27.4, -25, boards, 'rltb');
  b.hides('floor', { x0: -22.5, x1: -20.3, z0: -27.4, z1: -25 }, WALK - 0.3, WALK);
  palaceFront(b);
  palaceRoofs(b);
}

/** Two walls meet at their middle lines, so the corner of the house itself was missing on the outside. */
function palaceCorners(b: CastleBuilder): void {
  const { w } = b;
  const corner = (name: string, x: number, south: boolean, low: number, high: number, p: Paint) =>
    b.on(name, w, () => {
      const [x0, x1] = x < 0 ? [-26.4, -26] : [26, 26.4];
      const [z0, z1] = south ? [SOUTH, SOUTH + 0.4] : [NORTH - 0.35, NORTH];
      w.box(x0, x1, low, high, z0, z1, p, `${x < 0 ? 'l' : 'r'}${south ? 'f' : 'k'}t`);
      b.part(name, {
        ...{ x: x < 0 ? -26.2 : 26.2, halfX: 0.2, yMin: low, yMax: high },
        ...(south ? { z: SOUTH + 0.2, halfZ: 0.2 } : { z: NORTH - 0.18, halfZ: 0.18 }),
      });
    });
  for (const south of [true, false]) {
    corner('store_west', -26, south, -0.4, WALK, stone);
    corner('library_west', -26, south, WALK, PLATE, infill);
    corner('kitchen_east', 26, south, -0.4, PLATE, stone);
  }
}

/** Kunhuta lights the lanterns by the two doors, for whoever comes home (metres round the court). */
const DOOR_LANTERN_M = 2.55;
const DOOR_LANTERNS = [
  { wall: 'vestibule_south', x: -5.6 },
  { wall: 'vestibule_south', x: -1.75 },
  { wall: 'hall_south', x: 7.95 },
  { wall: 'hall_south', x: 12.05 },
].map((lantern) => ({ ...lantern, y: DOOR_LANTERN_M + 0.13, z: SOUTH + 0.8 }));

/** Before the window in the western gable (metres round the court): seen from Sedlo, 200 m away, every night and by everybody. */
const GABLE_LIGHT = { x: -26.8, y: PLATE + 1.5, z: (NORTH + SOUTH) / 2 };

/** What the palace shows the court: a plinth, piers between the rooms, courses, the shield over the door of the hall and the oak frame in the west. */
function palaceFront(b: CastleBuilder): void {
  const { w } = b;
  const face = SOUTH + 0.4;
  const pieceOf = (name: string): CastlePiece => {
    const id = b.idOf(name);
    return b.pieces.find((piece) => piece.id === id)!;
  };
  // Each is a piece of its own: it stands out of the wall, so whoever walks along the wall with the camera behind is hidden by it and not by the wall.
  const pier = (name: string, x: number, top: number) => {
    b.begin();
    const box = { x0: x - 0.45, x1: x + 0.45, z0: face, z1: face + 0.24 };
    b.hides('rim', box, -0.3, top, { on: pieceOf(name) });
    w.at(x, 0, face, 0, () => {
      w.box(-0.45, 0.45, -0.3, top - 0.5, 0, 0.24, dressed, 'rlf');
      w.quad(
        [-0.45, top - 0.5, 0.24],
        [0.45, top - 0.5, 0.24],
        [0.45, top, 0],
        [-0.45, top, 0],
        trim,
      );
    });
  };
  for (const [name, x0, x1] of [
    ['store_south', -26.4, -9.2],
    ['vestibule_south', -8.8, -5.3],
    ['vestibule_south', -2.1, 1.8],
    ['hall_south', 2.2, 8.3],
    ['hall_south', 11.7, 17.8],
    ['kitchen_south', 18.2, 26.4],
  ] as const)
    b.on(name, w, () =>
      w.at(0, 0, face, 0, () => {
        w.box(x0, x1, -0.4, 0.75, 0, 0.12, rubble, 'rlf');
        w.quad([x0, 0.75, 0.12], [x1, 0.75, 0.12], [x1, 0.87, 0], [x0, 0.87, 0], trim);
      }),
    );
  pier('hall_south', 2.5, 8.5);
  pier('hall_south', 17.5, 8.5);
  pier('vestibule_south', -8.5, 8.5);
  pier('kitchen_south', 25.9, 8.5);
  pier('store_south', -25.9, 4.8);
  pier('store_south', -17.4, 4.8);
  b.on('hall_south', w, () => w.at(0, 0, face, 0, () => shield(w, 10, 5.4, 0.85)));
  for (const { wall, x } of DOOR_LANTERNS)
    b.on(wall, w, () => w.at(0, 0, face, 0, () => wallLantern(w, x, DOOR_LANTERN_M)));
  // The beam under the storey of the family: a piece of its own as the piers, one looks along it.
  b.begin();
  w.at(0, 0, face, 0, () => stringCourse(w, -26.45, -8.95, WALK - 0.24, 0.26, 0.2, 0x5b4a39));
  const beam = { x0: -26.45, x1: -8.95, z0: face, z1: face + 0.2 };
  b.hides('rim', beam, WALK - 0.24, WALK + 0.02, { on: pieceOf('store_south') });
  b.on('store_south', w, () => {
    w.at(0, 0, face, 0, () => {
      for (const x of [-23.6, -20.2, -14.6, -11.4]) slit(w, x, 1.7);
    });
  });
  // Oak frame of the family's storey, on the court and on the west.
  for (const [name, x0, x1, at] of [
    ['chamber_south', -17.4, -9, [-15.2, -11.3]],
    ['library_south', -26.4, -17.4, [-23.8, -19.6]],
  ] as const) {
    const middle = (x0 + x1) / 2;
    const openings = at.map((x) => ({
      ...{ x0: x - middle - 0.62, x1: x - middle + 0.62 },
      ...{ y0: upstairs.sill, y1: upstairs.sill + upstairs.high + 0.1 },
    }));
    b.on(name, w, () =>
      w.at(middle, WALK, face, 0, () =>
        timberStorey(w, (x1 - x0) / 2, 0.05, 4.3, openings, 0x5a4634, (salt) => chance(x0, salt)),
      ),
    );
  }
  b.on('library_west', w, () =>
    w.at(-26.4, WALK, (NORTH + SOUTH) / 2, -Math.PI / 2, () => {
      const openings = [-3.6, 3.2].map((x) => ({ x0: x - 0.62, x1: x + 0.62, y0: 1.15, y1: 3.1 }));
      timberStorey(w, 8, 0.05, 4.3, openings, 0x5a4634, (salt) => chance(3, salt));
      for (const x of [-3.6, 3.2]) castleWindow(w, x, { ...upstairs, at: 0 }, 0.95);
    }),
  );
  // The ivy has had thirty years.
  b.on('kitchen_south', w, () =>
    w.at(0, 0, face, 0, () =>
      ivy(w, { x0: 24.6, x1: 26.3, top: 7.5 }, 0, 7.5, [], (salt) => chance(11, salt)),
    ),
  );
  b.on('store_south', w, () =>
    w.at(0, 0, face, 0, () =>
      ivy(w, { x0: -26.3, x1: -21.2, top: 4.6 }, 0, 4.6, [], (salt) => chance(13, salt)),
    ),
  );
}

/** What stands out of the slopes of a roof, for whoever looks past it: metres round the court. The middle of the roof is at (`x`, `plate`, `z`), its ridge runs along x. */
class RoofParts {
  readonly all: CastlePart[] = [];

  constructor(
    private readonly at: { readonly x: number; readonly plate: number; readonly z: number },
  ) {}

  box(x: number, z: number, halfX: number, halfZ: number, yMin: number, yMax: number): void {
    const { at } = this;
    this.all.push({
      ...{ x: at.x + x, z: at.z + z, halfX, halfZ },
      ...{ yMin: at.plate + yMin, yMax: at.plate + yMax },
    });
  }

  /** With its cap and pots (`chimney` in ./kit-parts). */
  stack(x: number, z: number, y: number, top: number): void {
    this.box(x, z, 0.54, 0.38, y - 0.5, top + 0.66);
  }

  /** On the southern slope, as wide and deep as `dormer` in ./kit-parts makes it. */
  dormer(shape: RoofShape, x: number): void {
    const front = shape.span * 0.66;
    const top = Math.min(roofLine(shape, front) + 1.86, shape.rise);
    const back = ((shape.rise - top) / shape.rise) * shape.span;
    const [near, far] = [front + 0.26, Math.max(back, 0)];
    this.box(x, (near + far) / 2, 0.9, (near - far) / 2, roofLine(shape, front) - 0.1, top);
  }
}

/** Corbels and a course under the eaves of the hall. They go with the roof and not with the wall: whoever walks along the palace looks through them. */
function eaves(b: CastleBuilder): void {
  const { w } = b;
  const face = SOUTH + 0.4;
  const rooms = [
    [-9, 2],
    [2, 18],
    [18, 26.4],
  ] as const;
  b.on('hall_roof', w, () => {
    for (const [x0, x1] of rooms) {
      w.at(0, 0, face, 0, () => stringCourse(w, x0, x1, 8.55, 0.2, 0.12, 0xb8b2a6));
      w.detail(() => {
        for (const at of bays((x1 - x0) / 2, Math.round((x1 - x0) / 1.05))) {
          const x = (x0 + x1) / 2 + at;
          w.box(x - 0.11, x + 0.11, 8.75, 9.3, face, face + 0.3, trim, 'rlfb', 0.8);
        }
      });
    }
  });
  b.part('hall_roof', {
    ...{ x: 8.7, z: face + 0.15, halfX: 17.7, halfZ: 0.15 },
    ...{ yMin: 8.55, yMax: 9.6 },
  });
}

/** Two roofs, so the house has a front and a wing: high slate over the hall, shingles over the family. */
function palaceRoofs(b: CastleBuilder): void {
  const { w } = b;
  const middle = (NORTH + SOUTH) / 2;
  const look = { frame: 0x4a3c30, light: 0.95, lattice: true, stone: false };
  const stack = (...[x, z, y, top, seed]: readonly [number, number, number, number, number]) => {
    chimney(w, x, z, y, top, (salt) => (salt === 32 ? 1 : chance(seed, salt)));
    parts.stack(x, z, y, top);
  };
  const lift = PLATE - 1;
  const hides = (x0: number, x1: number, shape: RoofShape) =>
    b.hides('roof', { x0, x1, z0: middle - 8.55, z1: middle + 8.55 }, 0.5, shape.rise + 1.15, {
      base: lift,
      slope: { kind: 'roof', ridge: 'x', plate: PLATE, shape },
      parts: parts.all,
    });

  b.begin(lift);
  let parts = new RoofParts({ x: 8.5, plate: PLATE, z: middle });
  w.at(8.5, 1, middle, 0, () => {
    const shape = castleRoof(w, { half: 17.8, span: 8.1, y: 0, rise: 8, hip: [0.32, 0.5] }, stone);
    w.quad(
      [-17.4, 0, 7.8],
      [17.4, 0, 7.8],
      [17.4, 0, -7.8],
      [-17.4, 0, -7.8],
      paint('planks', WOOD_DARK),
      0.3,
    );
    for (const x of [-11, -3.5, 4, 11.5]) {
      dormer(w, shape, x, look, warmLime);
      parts.dormer(shape, x);
    }
    stack(13.6, -3.4, 4, 9.6, 5);
    stack(1.5, -4.2, 3.4, 8.9, 8);
    // A little turret for a bell that nobody rings, over the door.
    turret(w, -12.2, shape.rise);
    parts.box(-12.2, 0, 1.15, 1.15, shape.rise - 0.7, shape.rise + 2.2);
    parts.box(-12.2, 0, 0.6, 0.6, shape.rise + 2.2, shape.rise + 6);
    hides(-9.6, 26.6, shape);
  });
  b.name('hall_roof', lift);
  eaves(b);
  b.begin(lift);
  b.name('family_roof', lift);
  parts = new RoofParts({ x: -17.9, plate: PLATE, z: middle });
  w.at(-17.9, 1, middle, 0, () => {
    const shape = castleRoof(
      w,
      { half: 8.4, span: 8.1, y: 0, rise: 6.2, hip: [0.45, 0] },
      infill,
      SHINGLES,
    );
    w.quad(
      [-8.2, 0, 7.8],
      [8.2, 0, 7.8],
      [8.2, 0, -7.8],
      [-8.2, 0, -7.8],
      paint('planks', WOOD_DARK),
      0.3,
    );
    for (const x of [-3.6, 3]) {
      dormer(w, shape, x, look, warmLime);
      parts.dormer(shape, x);
    }
    // The one light Sedlo sees at night: under the gable, over all battlements.
    w.at(-8.4, 0, 0, -Math.PI / 2, () =>
      castleWindow(w, 0, { at: 0, sill: 0.6, width: 1.5, high: 2, light: 0.03 }, 0.03),
    );
    stack(4.6, -3.2, 3, 7.4, 3);
    hides(-26.6, -9.2, shape);
  });
}

/** Over the stack of the kitchen, world metres: the only chimney that smokes. Sedlo has reported it for thirty years. */
export const KITCHEN_SMOKE = {
  ...{ x: CX + 8.5 + 13.6, y: CASTLE.court + PLATE + 9.6 + 0.6, z: CZ + (NORTH + SOUTH) / 2 - 3.4 },
  kind: 'chimney',
} as const;

function turret(w: KitWriter, x: number, ridge: number): void {
  w.at(x, ridge - 0.7, 0, 0, () => {
    const post = paint('beam', WOOD_DARK);
    w.box(-0.85, 0.85, 0, 0.9, -0.85, 0.85, paint('planks', WOOD_GREY), 'rlfk');
    for (const sx of [-1, 1])
      for (const sz of [-1, 1])
        w.box(
          sx * 0.78 - 0.09,
          sx * 0.78 + 0.09,
          0.9,
          2.3,
          sz * 0.78 - 0.09,
          sz * 0.78 + 0.09,
          post,
          'rlfk',
        );
    w.at(0, 0, 0, Math.PI / 4, () =>
      w.revolve(
        [
          [1.62, 2.2],
          [1.05, 2.9],
          [0, 5.4],
        ],
        4,
        paint('slate', SLATE.tint),
        { facets: true },
      ),
    );
    w.detail(() => {
      w.revolve(
        [
          [0.36, 1.1],
          [0.3, 1.35],
          [0.2, 1.75],
          [0, 1.85],
        ],
        9,
        paint('plaster', 0x8d7a4c, 'metal'),
      );
      w.box(-0.8, 0.8, 1.85, 1.98, -0.06, 0.06, post);
    });
    finial(w, 0, 5.3, 0, 1.4);
  });
}

/** The bunk room at the western wall. */
function bunkRoom(b: CastleBuilder): void {
  const { w } = b;
  const [x0, x1, z0, z1] = [-31.6, -22, -6, 9];
  const look = { thick: 0.8, base: 0.2, high: 3.2, foot: 0.6, outer: stone, inner: warmLime };
  const pane = { width: 0.85, sill: 1.05, high: 1.25, light: 0.95 } as const;
  b.begin(0.2);
  w.quad([x0, 0, z1], [x1, 0, z1], [x1, 0, z0], [x0, 0, z0], boards, 0.8);
  w.box(x1 - 0.8, x1 + 0.6, -0.3, -0.1, 0.2, 2.8, trim, 'rltfk');
  castleWall(b, x0, z1 - 0.4, x1, z1 - 0.4, {
    ...{ ...look, name: 'bunk_south', rooms: { inner: 'bunk_room' } },
    windows: [{ ...pane, at: -27.6 }],
  });
  castleWall(b, x0, z0 + 0.4, x1, z0 + 0.4, {
    ...{
      ...look,
      outer: warmLime,
      inner: stone,
      name: 'bunk_north',
      rooms: { outer: 'bunk_room' },
    },
    windows: [{ ...pane, at: -27.6 }],
  });
  castleWall(b, x1 - 0.4, z0, x1 - 0.4, z1, {
    ...{ ...look, doors: [[1.5, 2.6, 2.4]], name: 'bunk_east', rooms: { inner: 'bunk_room' } },
    windows: [-2.1, 5].map((at) => ({ ...pane, at })),
  });
  castleWall(b, x0 + 0.4, z0, x0 + 0.4, z1, {
    ...{ ...look, outer: warmLime, inner: stone, name: 'bunk_west', rooms: { outer: 'bunk_room' } },
  });
  b.on('bunk_east', w, () =>
    w.at(x1, 0, 0, Math.PI / 2, () => {
      w.box(-8.9, -2.9, -0.3, 0.6, 0, 0.1, rubble, 'rltf');
      w.box(-0.1, 5.9, -0.3, 0.6, 0, 0.1, rubble, 'rltf');
    }),
  );
  // Its frame lies lower than the eaves: whatever is under the frame would stay when the roof goes.
  const lift = 2.4;
  b.begin(lift);
  const [mx, mz] = [(x0 + x1) / 2, (z0 + z1) / 2];
  w.at(mx, 3.4 - lift, mz, Math.PI / 2, () => {
    const size = {
      half: (z1 - z0) / 2,
      span: (x1 - x0) / 2,
      y: 0,
      rise: 4,
      hip: [0.4, 0.4],
    } as const;
    const shape = castleRoof(w, size, warmLime, SHINGLES);
    dormer(w, shape, -3.4, { frame: 0x4a3c30, light: 0.95, lattice: true }, warmLime);
    chimney(w, 4.6, 1.8, 2.2, 5, (salt) => chance(21, salt));
    // The ridge runs to the north here: what is along it in the frame of the roof is across the court.
    const upright = new RoofParts({ x: 0, plate: 0, z: 0 });
    upright.stack(4.6, 1.8, 2.2, 5);
    upright.dormer(shape, -3.4);
    const parts = upright.all.map(({ x, z, halfX, halfZ, yMin, yMax }) => ({
      ...{ x: mx + z, z: mz - x, halfX: halfZ, halfZ: halfX },
      ...{ yMin: yMin + 3.4, yMax: yMax + 3.4 },
    }));
    const box = { x0: x0 - 0.45, x1: x1 + 0.45, z0: z0 - 0.3, z1: z1 + 0.3 };
    b.hides('roof', box, 0.6, 5.15, {
      ...{ base: lift, parts },
      slope: { kind: 'roof', ridge: 'z', plate: 3.4, shape },
    });
  });
}

/** The whole castle: what stands and moves is written into the two writers, the rooms bring one each. */
export interface BuiltCastle {
  readonly pieces: readonly CastlePiece[];
  readonly rooms: readonly FurnishedRoom[];
  /** Hoops of candles: there only for whoever is in the room. */
  readonly hung: readonly FurnishedRoom[];
  readonly lamps: readonly RoomLamp[];
  readonly windows: readonly RoomWindow[];
  /** Night lanterns and the light in the gable, metres round the court; `piece` = what they hang on. */
  readonly lanterns: readonly { x: number; y: number; z: number; power: number; piece: number }[];
}

/** `landAt` = the land without floors (the ward stands on its slope). */
export function buildCastle(
  w: KitWriter,
  moving: KitWriter,
  ward: KitWriter,
  landAt: (x: number, z: number) => number,
): BuiltCastle {
  const b = new CastleBuilder(w, moving);
  ring(b);
  bastions(b);
  wallStairs(b);
  tower(b);
  bridge(b, (x, z) => landAt(CX + x, CZ + z) - CASTLE.court);
  palace(b);
  bunkRoom(b);
  w.detail(() => courtGoods(b));
  // Kerb of the old lime tree.
  b.free(w, () => w.at(-12.75, 0, 3.75, 0, () => treeKerb(w, 0.78, 0.42)));
  const rooms = furnish(b);
  b.w = ward;
  castleWard(b, landAt);
  const { pieces, lamps, windows } = b;
  const hung = [...b.hung].map(([id, writer]) => ({ id, w: writer }));
  const lanterns = [
    ...DOOR_LANTERNS.map(({ wall, x, y, z }) => ({ x, y, z, power: 5, piece: b.idOf(wall) })),
    ...STAIR_LANTERNS.map((at) => ({ ...at, power: 5, piece: 0 })),
    ...TERRACE_LANTERNS.map((at) => ({ ...at, power: 5, piece: b.idOf('terrace') })),
    { ...GABLE_LIGHT, power: 14, piece: b.idOf('family_roof') },
  ];
  return { pieces, rooms, hung, lamps, windows, lanterns };
}
