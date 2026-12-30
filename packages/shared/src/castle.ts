/**
 * H1 (ADR 0102, docs/milestones/H1.md): the ground plan of the castle Strážov over Pobořená brána. One plan for the map
 * generator (which cells are open, the rectangles of `map.floors`, the rock under it all) and for the client, which builds its walls
 * upon it: what is closed is what one sees. The simulation and the server know nothing of it.
 *
 * All rectangles are world metres (x east, z south), heights are metres over the sea. The numbers were written round the middle of
 * the court (`CASTLE`) and walked through in the design before anything was built.
 */
import type { MapFloor } from '@ronnage/content-schema';

/** An axis-aligned rectangle (m); its edges belong to it. */
export interface CastleRect {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

/** Something one cannot walk through: walls, the bodies of the towers, the houses of the ward. The client draws every one of them. */
export interface CastleSolid extends CastleRect {
  readonly id: string;
}

export const CASTLE = {
  /** Middle of the court. */
  x: 954,
  z: 529,
  /** Height of the court. Whatever is lower or higher counts from here. */
  court: 32,
  /** The way on the walls and the upper rooms over the court (m). */
  walk: 5,
  /** The ground rooms over the court: two steps (m). */
  room: 0.4,
  /** Top of the tower over the court (m). */
  tower: 13,
  /** Middle lines of the walls, half the size of the ring (m). */
  halfX: 34,
  halfZ: 28,
  /** Bed of the moat and the water that stands in it, under the court (m). */
  moat: -8,
  water: -6.3,
} as const;

/** Everything the castle may change lies in here: rock, moat, ward, the foot of the mountain in the east. Nothing scatters inside. */
export const CASTLE_LAND: CastleRect = { x0: 894, z0: 488, x1: 1012, z1: 604 };

/** Written round the middle of the court. */
const around = (x0: number, x1: number, z0: number, z1: number): CastleRect => ({
  x0: CASTLE.x + x0,
  z0: CASTLE.z + z0,
  x1: CASTLE.x + x1,
  z1: CASTLE.z + z1,
});
const world = (x0: number, x1: number, z0: number, z1: number): CastleRect => ({ x0, z0, x1, z1 });

/**
 * The waystone of the court, east of the well: from the passage the right leaf of the gate hides it, the first step into the court shows it
 * whole. More than 8 m from every raised floor, so nobody finds or uses it from a wall or from the stairs of the tower; the ways from the
 * gate to both doors of the palace and the round of Lampert pass it by.
 */
export const CASTLE_WAYSTONE = { id: 'strazov', x: CASTLE.x + 10, z: CASTLE.z + 10 } as const;

/** Floors are written `[x0, x1, z0, z1]` round the middle of the court, heights over it. */
type Four = readonly [number, number, number, number];
const flat = ([x0, x1, z0, z1]: Four, y: number, room?: string): MapFloor => ({
  x: CASTLE.x + x0,
  z: CASTLE.z + z0,
  width: x1 - x0,
  depth: z1 - z0,
  y: CASTLE.court + y,
  ...(room === undefined ? {} : { room }),
});
const ramp = (four: Four, axis: 'x' | 'z', from: number, to: number, room?: string): MapFloor => ({
  ...flat(four, from, room),
  ramp: { axis, to: CASTLE.court + to },
});

const { halfX: HX, halfZ: HZ, walk: WALK, room: ROOM, tower: TOP } = CASTLE;
/** Half the way on a wall (m). */
const HALF_WALK = 1.5;
/** Half a bastion from parapet to parapet (m). */
const BASTION = 3.4;
/** So far from the middle of the gate the way on the walls ends on both sides (m). There is no way over the gate and never a second gate. */
const GATE_END = 7.4;
const CORNERS = [-1, 1].flatMap((sx) => [-1, 1].map((sz) => [sx * HX, sz * HZ] as const));

/** The way round on the walls: from the west side of the gate all round to its east side. */
const WALLS: readonly MapFloor[] = [
  flat([-HX - HALF_WALK, -HX + HALF_WALK, -HZ, HZ], WALK),
  flat([HX - HALF_WALK, HX + HALF_WALK, -HZ, HZ], WALK),
  flat([-HX, HX, -HZ - HALF_WALK, -HZ + HALF_WALK], WALK),
  flat([-HX, -GATE_END, HZ - HALF_WALK, HZ + HALF_WALK], WALK),
  flat([GATE_END, HX, HZ - HALF_WALK, HZ + HALF_WALK], WALK),
  ...CORNERS.map(([x, z]) => flat([x - BASTION, x + BASTION, z - BASTION, z + BASTION], WALK)),
  // Up from the court on both sides of the gate.
  ramp([-27, -17, 23.6, 25.4], 'x', 0, WALK),
  flat([-17.4, -14.2, 23.6, 27], WALK),
  ramp([17, 27, 23.6, 25.4], 'x', WALK, 0),
  flat([14.2, 17.4, 23.6, 27], WALK),
];

/**
 * The terrace on the northern wall towards Bílá stužka: as high as the way on the walls and wide open to it, on a spur of the rock. Its two
 * corners are cut off; flowers stand in them (`terrace_flowers_…`).
 */
export const CASTLE_TERRACE = {
  /** Inside the parapet: along the wall, and the narrower end over the drop. */
  floors: [flat([7, 16.8, -33.4, -29.4], WALK), flat([9, 14.8, -35.4, -33.4], WALK)],
  /** Its masonry. */
  body: around(6.2, 17.6, -36.2, -28),
} as const;

/** Two flights round the tower: from the eastern wall along its south side, a landing, along its west side, and in at the top. */
export const CASTLE_TOWER = {
  /** Its body without the stairs. */
  body: around(21, 30.4, -0.5, 9.2),
  floors: [
    flat([30.4, 33.2, 9.4, 11.2], WALK),
    ramp([20.9, 30.6, 9.4, 11.2], 'x', 9.4, WALK),
    flat([18.8, 21, 9.4, 11.2], 9.4),
    ramp([18.8, 20.6, 1.6, 9.5], 'z', TOP, 9.4),
    flat([18.8, 22, 0.4, 1.7], TOP),
    flat([21.5, 29.4, 0.4, 7.9], TOP),
  ],
} as const;

/** Rooms: east of the grand stairs on the ground, west of them at the height of the walls, never one above the other. */
const ROOMS: readonly MapFloor[] = [
  flat([-8.5, 1.5, -15.2, -10.6], ROOM, 'vestibule'),
  flat([-1.5, 1.5, -24.4, -15], ROOM, 'vestibule'),
  // Behind the grand stairs.
  flat([-8.5, 1.5, -24.4, -20.6], ROOM, 'vestibule'),
  ramp([-8.5, -1.5, -19.8, -16.2], 'x', WALK, ROOM, 'vestibule'),
  flat([2.5, 17.4, -24.4, -10.6], ROOM, 'hall'),
  flat([18.4, 25.4, -24.4, -10.6], ROOM, 'kitchen'),
  flat([-17, -9.5, -24.4, -10.6], WALK, 'chamber'),
  flat([-25.4, -17.9, -24.4, -10.6], WALK, 'library'),
  flat([-30.8, -22.8, -5, 8], 0.2, 'bunk_room'),
];

/** Thresholds: where a floor goes through a wall. */
const DOORS: readonly MapFloor[] = [
  flat([-5, -2.4, -10.7, -8.4], 0.2),
  flat([8.6, 11.4, -10.7, -8.4], 0.2),
  flat([1.4, 2.6, -14.6, -12], ROOM, 'hall'),
  flat([17.3, 18.5, -14.6, -12.2], ROOM, 'kitchen'),
  flat([-9.6, -8.4, -19.8, -16.2], WALK, 'chamber'),
  flat([-18, -16.9, -19.2, -16.8], WALK, 'library'),
  // From the library straight out to the battlements.
  flat([-22.5, -20.3, -27.4, -24.3], WALK),
  flat([-23, -21.4, 0.2, 2.8], 0.1),
];

/** Over the moat to the only gate, on to where the bank is level again. */
export const CASTLE_BRIDGE: MapFloor = ramp([-2.3, 2.3, 30.4, 47.2], 'z', 0, -1.3);

/** `map.floors` of the castle. */
export const CASTLE_FLOORS: readonly MapFloor[] = [
  ...WALLS,
  ...CASTLE_TERRACE.floors,
  ...CASTLE_TOWER.floors,
  ...ROOMS,
  ...DOORS,
  CASTLE_BRIDGE,
];

/** Rooms with the outline of their floor and its height, for whoever takes away roofs and walls in front of them. */
export const CASTLE_ROOMS = [
  { id: 'vestibule', y: ROOM, ...around(-9, 2, -25, -10.2) },
  { id: 'hall', y: ROOM, ...around(2, 18, -25, -10.2) },
  { id: 'kitchen', y: ROOM, ...around(18, 26, -25, -10.2) },
  { id: 'chamber', y: WALK, ...around(-17.4, -9, -25, -10.2) },
  { id: 'library', y: WALK, ...around(-26, -17.4, -25, -10.2) },
  { id: 'bunk_room', y: 0.2, ...around(-31.4, -22.2, -5.6, 8.6) },
] as const;

/**
 * What stands in the rooms and along the palace and stops people, with the space of its chairs: closed although a floor lies under it. Shelves along a northern wall
 * need nothing, the floor ends before them. The client draws every piece
 * (`render/town/castle-rooms.ts`). at least a metre stays free between two pieces, nothing stands at a door and nothing on the places of docs/milestones/H1.md §4.
 */
export const CASTLE_FURNITURE: readonly CastleSolid[] = [
  // Eight suits of armour along the front of the palace, five metres apart where a door is (`armour_court_<n>` in the client).
  ...[-22, -16.5, -11, -6.8, -0.6, 6.7, 13.3, 19.2].map((x, i) => ({
    id: `suit_${i + 1}`,
    ...around(x - 0.5, x + 0.5, -9.5, -8.5),
  })),
  { id: 'hall_hearth', ...around(8, 12, -25, -23.5) },
  { id: 'hall_table', ...around(8, 12, -21, -15.5) },
  { id: 'hall_table_head', ...around(9, 11, -22.5, -21) },
  { id: 'hall_sideboard', ...around(2, 3, -20.5, -17) },
  { id: 'hall_barrels', ...around(16.5, 18, -20.5, -17) },
  { id: 'kitchen_hearth', ...around(20, 26, -25, -23.5) },
  { id: 'kitchen_table', ...around(20.5, 23.5, -21.5, -20) },
  { id: 'kitchen_counter', ...around(24.5, 26, -19, -12) },
  { id: 'kitchen_sacks', ...around(18, 19, -23.5, -20) },
  { id: 'kitchen_barrels', ...around(20, 23.5, -11.5, -10) },
  { id: 'vestibule_halberds', ...around(-9, -8, -14.5, -11.5) },
  { id: 'vestibule_bench', ...around(1, 2, -21, -17.5) },
  { id: 'vestibule_store', ...around(-9, -4, -25, -24) },
  { id: 'chamber_bed', ...around(-16.5, -14.5, -25, -22) },
  { id: 'chamber_table', ...around(-15, -13, -12, -10) },
  { id: 'chamber_chest', ...around(-10.5, -9, -13.5, -11.5) },
  { id: 'library_west', ...around(-26, -25, -25, -10) },
  { id: 'library_south', ...around(-25, -17, -11, -10) },
  { id: 'library_east', ...around(-18.5, -17, -15.5, -11) },
  { id: 'library_desk', ...around(-23.5, -20.5, -14.5, -13.5) },
  { id: 'bunk_1', ...around(-31, -28.5, -5, -4) },
  { id: 'bunk_2', ...around(-31, -28.5, -2.5, -1.5) },
  { id: 'bunk_3', ...around(-31, -28.5, 0, 1) },
  { id: 'bunk_4', ...around(-31, -28.5, 2.5, 3.5) },
  { id: 'bunk_5', ...around(-31, -28.5, 5, 6) },
  { id: 'bunk_6', ...around(-25, -22.5, 5.5, 6.5) },
  { id: 'bunk_table', ...around(-27, -25.5, -4, -3) },
  { id: 'bunk_stove', ...around(-24, -22.5, -5.5, -4) },
  // One sits here and looks at the falling water.
  { id: 'terrace_bench', ...around(10.5, 13.5, -32.5, -31.5) },
];

/** Masonry of the castle. A floor that lies over it is open all the same, but for `CASTLE_FURNITURE`. */
export const CASTLE_SOLIDS: readonly CastleSolid[] = [
  { id: 'wall_south_west', ...around(-HX - 2.4, -7, HZ - 2.6, HZ + 2.6) },
  { id: 'wall_south_east', ...around(7, HX + 2.4, HZ - 2.6, HZ + 2.6) },
  { id: 'gate_west', ...around(-7, -2.6, HZ - 2.2, HZ + 2.6) },
  { id: 'gate_east', ...around(2.6, 7, HZ - 2.2, HZ + 2.6) },
  { id: 'wall_north', ...around(-HX - 2.4, HX + 2.4, -HZ - 2.6, -HZ + 2.6) },
  { id: 'wall_west', ...around(-HX - 2.6, -HX + 2.6, -HZ, HZ) },
  { id: 'wall_east', ...around(HX - 2.6, HX + 2.6, -HZ, HZ) },
  ...CORNERS.map(([x, z]) => ({
    id: `bastion_${z < 0 ? 'north' : 'south'}_${x < 0 ? 'west' : 'east'}`,
    ...around(x - 5, x + 5, z - 5, z + 5),
  })),
  { id: 'stairs_west', ...around(-27, -13.6, 23.1, 26) },
  { id: 'stairs_east', ...around(13.6, 27, 23.1, 26) },
  { id: 'palace', ...around(-26.4, 26.4, -26, -9.5) },
  { id: 'bunk_room', ...around(-32, -22, -6, 9) },
  { id: 'terrace', ...CASTLE_TERRACE.body },
  { id: 'tower', ...around(17.8, 32.4, -0.6, 12.2) },
  { id: 'well', ...around(-1.3, 1.3, 8.7, 11.3) },
  { id: 'lime_tree', ...around(-13.6, -12.2, 3, 4.4) },
  { id: 'waystone', ...around(9.4, 10.6, 9.4, 10.6) },
];

/**
 * The moat: water at `CASTLE.water` under the southern wall and round the south-western bastion. How far it reaches says the land (tools/map-gen
 * castle-rock.ts): within these rectangles whatever lies lower than the water is under it, the rest is its bank.
 */
export const CASTLE_MOAT: readonly CastleRect[] = [
  world(899, 996, 559, 575.5),
  world(900, 914, 542, 559),
];

/** The outer ward on the slope as it always was, inside what the colossus left of its wall. */
export const CASTLE_WARD: CastleRect = world(897, 990, 574, 604);

/** The garden in the sun of the ward, watered by the spring: one walks in from there and from the way up. */
export const CASTLE_GARDEN: CastleRect = world(936, 967, 589.5, 598);
/** Its low wall, open to the spring and to the way, and what stands along its southern side and in its middle. */
const GARDEN_SOLIDS: readonly CastleSolid[] = [
  { id: 'garden_wall_west_1', ...world(935, 936, 588.5, 592) },
  { id: 'garden_wall_west_2', ...world(935, 936, 595, 599) },
  { id: 'garden_wall_north_1', ...world(935, 950, 588.5, 589.5) },
  { id: 'garden_wall_north_2', ...world(953, 968, 588.5, 589.5) },
  { id: 'garden_wall_east', ...world(967, 968, 588.5, 599) },
  { id: 'garden_wall_south', ...world(935, 968, 598, 599) },
  { id: 'garden_hives', ...world(937.5, 942.5, 597, 598) },
  { id: 'garden_bench', ...world(950, 953, 597, 598) },
  { id: 'garden_tools', ...world(957, 960, 597, 598) },
  { id: 'garden_sundial', ...world(951, 952, 593, 594) },
];

export const CASTLE_WARD_SOLIDS: readonly CastleSolid[] = [
  { id: 'ward_wall_west_north', ...world(896, 897.5, 574, 584) },
  { id: 'ward_wall_west_south', ...world(896, 897.5, 594, 604) },
  { id: 'ward_wall_south_1', ...world(896, 914, 602.5, 604) },
  { id: 'ward_wall_south_2', ...world(922, 950, 602.5, 604) },
  { id: 'ward_wall_south_3', ...world(960, 978, 602.5, 604) },
  { id: 'ward_wall_east', ...world(989.5, 991, 576, 590) },
  { id: 'outer_gate_north', ...world(894.5, 899, 583, 586) },
  { id: 'outer_gate_south', ...world(894.5, 899, 592, 595) },
  { id: 'stables', ...world(919, 937, 575.5, 581) },
  { id: 'smithy', ...world(941, 949, 575.5, 580.5) },
  { id: 'spring', ...world(929, 932, 592, 595) },
  { id: 'bread_catapult', ...world(972, 978, 586, 592) },
  { id: 'dovecote', ...world(984, 987, 579, 582) },
  ...GARDEN_SOLIDS,
];

/** The way up: from the trade road at Pobořená brána through the outer gate and the ward to the bridge. */
export const CASTLE_ROAD: readonly { readonly x: number; readonly z: number }[] = [
  { x: 850, z: 590 },
  { x: 866, z: 587.5 },
  { x: 884, z: 588 },
  { x: 898, z: 589 },
  { x: 920, z: 588 },
  { x: 940, z: 586 },
  { x: 951, z: 582 },
  { x: 954, z: 575 },
];

export const inCastleRect = ({ x0, z0, x1, z1 }: CastleRect, x: number, z: number): boolean =>
  x >= x0 && x <= x1 && z >= z0 && z <= z1;

const onFloor = (x: number, z: number): boolean =>
  CASTLE_FLOORS.some(
    (floor) =>
      x >= floor.x && z >= floor.z && x <= floor.x + floor.width && z <= floor.z + floor.depth,
  );
/** Between the walls, the passage under the gate included. */
const COURT: CastleRect = around(-HX, HX, -HZ, HZ + 2.6);

/**
 * What the plan has at a point: null = nothing, the land is as it is. `solid` is closed, `moat` is water or its bank as the land lies there,
 * everything else is open.
 */
export type CastlePlace = 'floor' | 'court' | 'garden' | 'ward' | 'moat' | 'solid';

export function castlePlaceAt(x: number, z: number): CastlePlace | null {
  if (!inCastleRect(CASTLE_LAND, x, z)) return null;
  if (CASTLE_FURNITURE.some((piece) => inCastleRect(piece, x, z))) return 'solid';
  if (onFloor(x, z)) return 'floor';
  if (CASTLE_SOLIDS.some((solid) => inCastleRect(solid, x, z))) return 'solid';
  if (inCastleRect(COURT, x, z)) return 'court';
  if (CASTLE_WARD_SOLIDS.some((solid) => inCastleRect(solid, x, z))) return 'solid';
  if (CASTLE_MOAT.some((arm) => inCastleRect(arm, x, z))) return 'moat';
  if (inCastleRect(CASTLE_GARDEN, x, z)) return 'garden';
  return inCastleRect(CASTLE_WARD, x, z) ? 'ward' : null;
}
