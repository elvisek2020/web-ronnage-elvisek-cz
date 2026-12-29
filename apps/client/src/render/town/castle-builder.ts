/**
 * H1 (docs/modules/client-castle.md): what every part of the castle is written with. Local metres round the middle of the court (x east, z south),
 * y over the court. Whatever a character passes is a piece with an id of its own, so that ./castle-cut takes away just that; whatever hangs on
 * a wall is written into that wall (`on`), so it goes with it.
 */
import { CASTLE } from '@ronnage/shared';
import {
  partOfWorld,
  slopeOverSea,
  type CastleOpening,
  type CastlePart,
  type CastlePiece,
  type CastleSlope,
} from './castle-cut';
import { TRIP_STEP } from './castle-hooks';
import type { CastleRoomId, RoomLamp, RoomWindow } from './castle-light';
import { cutSolid } from './cutaway';
import {
  archBand,
  archFill,
  archPoints,
  bays,
  gableRoof,
  gableWall,
  paint,
  shade,
  type RoofShape,
} from './kit-parts';
import { KitWriter, type BuildingFrame, type Paint } from './kit-writer';
import { TRIM_STONE, WALL_STONE, WOOD_DARK, type RoofLook } from './town-palette';
import { TOWN_CUT_M } from './types';

const { x: CX, z: CZ, court: COURT } = CASTLE;

export const stone = paint('stone', 0xb2ada2);
export const dressed = paint('stone', WALL_STONE);
export const rubble = paint('rubble', 0x8a8478);
export const paving = paint('rubble', 0x99917f);
export const trim = paint('plaster', TRIM_STONE);
export const lime = paint('plaster', 0xd9cfba);
export const flags = paint('stone', 0x9d9588);
export const boards = paint('planks', 0x9a7a55);
export const oak = paint('beam', WOOD_DARK);

export const PARAPET_M = 0.4;
export const PARAPET_HIGH_M = 0.95;
/** A merlon stands so much over the parapet (m). */
export const MERLON_M = 0.75;
/** Coping stones on both (m). */
const COPING_M = 0.1;

export interface Box {
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
}
/** An opening of a wall: its middle along the wall, width, height over the floor of the wall. */
export type CastleDoor = readonly [middle: number, width: number, high: number];

/** Windows of a wall in metres round the court; `light` as in `windowPart` (over 0.72 = dark all night). */
export interface CastleWindow {
  readonly at: number;
  /** Over the foot of the wall. */
  readonly sill: number;
  readonly width: number;
  readonly high: number;
  readonly light: number;
  readonly pointed?: boolean;
}

/** Numbers of things that never give way start here: no piece of the castle reaches it. */
const LOOSE_IDS = 1000;

/** Repeatable chance: 0 to 1. */
export const chance = (seed: number, salt = 0): number => {
  const s = Math.sin(seed * 127.1 + salt * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

interface NamedWall {
  readonly id: number;
  readonly base: number;
}

/** What `CastleBuilder.hides` may know besides the box. */
export interface HiddenShape {
  readonly base?: number;
  readonly id?: number;
  readonly on?: CastlePiece;
  readonly slope?: CastleSlope;
  readonly openings?: readonly CastleOpening[];
  /** What stands out of the box and goes with it. */
  readonly parts?: readonly CastlePart[];
}
/** Writes the castle piece by piece; `pieces` is what ./castle-cut has to know about each. */
export class CastleBuilder {
  readonly pieces: CastlePiece[] = [];
  readonly lamps: RoomLamp[] = [];
  readonly windows: RoomWindow[] = [];
  /** One writer for every room: its furniture and the faces of its walls, which nobody sees while the roof is on. */
  readonly rooms = new Map<CastleRoomId, KitWriter>();
  /** What hangs in the middle of a room under its roof (a hoop of candles), one writer each: only whoever is in that room sees it (./castle-layer). */
  readonly hung = new Map<CastleRoomId, KitWriter>();
  private readonly walls = new Map<string, NamedWall>();
  private readonly parts = new Map<number, CastlePart[]>();
  private last = 0;
  private frame: BuildingFrame | null = null;
  private loose = LOOSE_IDS;

  constructor(
    /** Where the pieces are written now: the castle, then its ward, which is a mesh of its own. */
    public w: KitWriter,
    readonly moving: KitWriter,
  ) {}

  /** Starts a piece whose local ground (and cut) is `base` over the court. `rim` = height from which on it is a piece of its own. */
  begin(
    base = 0,
    at: { x: number; z: number; rot: number } = { x: 0, z: 0, rot: 0 },
    rim?: number,
  ): number {
    const id = ++this.last;
    const frame = {
      ...{ id, x: CX + at.x, y: COURT + base, z: CZ + at.z, rot: at.rot },
      ...(rim === undefined ? {} : { rim: { id: ++this.last, from: rim } }),
    };
    this.frame = frame;
    this.w.begin(frame);
    this.moving.begin(frame);
    return id;
  }

  /**
   * The piece begun last (or its rim) hides whoever is behind this box (`low` … `high` over its base). `shape`: heights over the court, openings and parts in metres
   * round it. Returns the piece, for what stands `on` it.
   */
  hides(
    kind: CastlePiece['kind'],
    { x0, x1, z0, z1 }: Box,
    low: number,
    high: number,
    { base = 0, id = this.last, on, slope, openings, parts = [] }: HiddenShape = {},
  ): CastlePiece {
    const alongX = x1 - x0 > z1 - z0;
    const own = parts.map(partOfWorld);
    const piece: CastlePiece = {
      ...{ id, kind, base: COURT + base },
      ...{ x: CX + (x0 + x1) / 2, z: CZ + (z0 + z1) / 2 },
      ...{ halfX: (x1 - x0) / 2, halfZ: (z1 - z0) / 2 },
      ...{ yMin: COURT + base + low, yMax: COURT + base + high + (kind === 'rim' ? COPING_M : 0) },
      ...(on ? { on } : {}),
      ...(slope ? { slope: slopeOverSea(slope) } : {}),
      parts: own,
      ...(openings?.length
        ? {
            openings: openings.map(({ from, to, top }) => ({
              from: from + (alongX ? CX : CZ),
              to: to + (alongX ? CX : CZ),
              top: COURT + top,
            })),
          }
        : {}),
    };
    this.pieces.push(piece);
    this.parts.set(id, own);
    return piece;
  }

  room(id: CastleRoomId): KitWriter {
    let writer = this.rooms.get(id);
    if (!writer) this.rooms.set(id, (writer = new KitWriter()));
    return writer;
  }

  hang(id: CastleRoomId, draw: (w: KitWriter) => void): void {
    let writer = this.hung.get(id);
    if (!writer) this.hung.set(id, (writer = new KitWriter()));
    this.free(writer, () => draw(writer));
  }

  /** Gives the piece begun last a name for `on`. */
  name(name: string, base = 0, id = this.last): void {
    this.walls.set(name, { id, base });
  }

  /** Something that stands out of a named piece by more than a hand and goes with it: `box` in metres round the court and over it. */
  part(name: string, box: CastlePart): void {
    this.parts.get(this.idOf(name))?.push(partOfWorld(box));
  }

  /** Id of a named piece, for whoever has to go with it without being written into it. */
  idOf(name: string): number {
    const wall = this.walls.get(name);
    if (!wall) throw new Error(`castle: no wall "${name}"`);
    return wall.id;
  }

  /** Writes something that belongs to a named piece and goes with it, into `w`; metres of the court, y over it. */
  on(name: string, w: KitWriter, draw: () => void): void {
    const wall = this.walls.get(name);
    if (!wall) throw new Error(`castle: no wall "${name}"`);
    const frame = { id: wall.id, x: CX, y: COURT + wall.base, z: CZ, rot: 0 };
    w.begin(frame);
    w.at(0, -wall.base, 0, 0, draw);
  }

  /** Something that stands by itself and never gives way. */
  free(w: KitWriter, draw: () => void): void {
    w.begin({ id: ++this.loose, x: CX, y: COURT, z: CZ, rot: 0 });
    draw();
  }

  /** Writer of a room in the frame of the piece begun last: the side of a wall that looks into it. */
  side(id: CastleRoomId): KitWriter {
    const writer = this.room(id);
    if (this.frame) writer.begin(this.frame);
    return writer;
  }

  lamp(room: CastleRoomId, x: number, y: number, z: number, power: number): void {
    this.lamps.push({ room, x, y, z, power });
  }
}

/** Merlons on a parapet from (x0, z0) to (x1, z1), axis aligned; the parapet stands on `y`. */
export function parapet(
  b: CastleBuilder,
  { x0, x1, z0, z1 }: Box,
  y: number,
  merlons = true,
): void {
  const { w } = b;
  const alongX = x1 - x0 > z1 - z0;
  w.box(x0, x1, y, y + PARAPET_HIGH_M, z0, z1, dressed, 'rltfk');
  // Worn coping stones.
  const [ox, oz] = alongX ? [0, 0.05] : [0.05, 0];
  w.detail(() =>
    w.box(
      ...([x0 - ox, x1 + ox, y + PARAPET_HIGH_M, y + PARAPET_HIGH_M + 0.07] as const),
      ...([z0 - oz, z1 + oz, trim, 'rltfk'] as const),
    ),
  );
  if (!merlons) return;
  const length = alongX ? x1 - x0 : z1 - z0;
  const top = y + PARAPET_HIGH_M;
  for (const at of bays(length / 2, Math.max(1, Math.round(length / 1.55)))) {
    const [mx, mz] = [(x0 + x1) / 2 + (alongX ? at : 0), (z0 + z1) / 2 + (alongX ? 0 : at)];
    const [hx, hz] = alongX ? [0.45, (z1 - z0) / 2] : [(x1 - x0) / 2, 0.45];
    // Nobody built them alike.
    const high = MERLON_M - 0.07 * chance(mx, mz);
    w.box(mx - hx, mx + hx, top, top + high, mz - hz, mz + hz, dressed, 'rlfk');
    w.detail(() =>
      w.box(
        ...([mx - hx - 0.05, mx + hx + 0.05, top + high, top + high + 0.09] as const),
        ...([mz - hz - 0.05, mz + hz + 0.05, trim, 'rltfk'] as const),
      ),
    );
  }
}

/** Rectangle of a wall in tiles no larger than `TILE_M`, so that the light baked into its corners has corners enough. `side` 1 = faces +z. */
const TILE_M = 1.3;
export function tiled(
  w: KitWriter,
  ...[x0, x1, y0, y1, z, side, p]: readonly [
    ...[number, number, number, number, number],
    1 | -1,
    Paint,
  ]
): void {
  const [nx, ny] = [Math.ceil((x1 - x0) / TILE_M), Math.ceil((y1 - y0) / TILE_M)];
  const shadeOf = (y: number) => {
    const [low, high] = [y - y0, y1 - y];
    return 1 - 0.3 * Math.exp(-low / 0.45) - 0.22 * Math.exp(-high / 0.8);
  };
  // The outer face and the roof throw the shadow already.
  w.detail(() => {
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < ny; j++) {
        const [a, c] = [x0 + ((x1 - x0) * i) / nx, x0 + ((x1 - x0) * (i + 1)) / nx];
        const [e, g] = [y0 + ((y1 - y0) * j) / ny, y0 + ((y1 - y0) * (j + 1)) / ny];
        const [l, r] = side > 0 ? [a, c] : [c, a];
        const ao = [shadeOf(e), shadeOf(e), shadeOf(g), shadeOf(g)];
        w.quad([l, e, z], [r, e, z], [r, g, z], [l, g, z], p, ao);
      }
  });
}

/** What a wall of a house is made of. */
export interface WallLook {
  readonly thick: number;
  /** Over the court. */
  readonly base: number;
  readonly high: number;
  readonly doors?: readonly CastleDoor[];
  readonly windows?: readonly CastleWindow[];
  /** `outer` faces south or east. */
  readonly outer?: Paint;
  readonly inner?: Paint;
  /** The rooms its two sides look into: their windows let the day in and their faces take the light of the lamps. */
  readonly rooms?: { readonly outer?: CastleRoomId; readonly inner?: CastleRoomId };
  /** Masonry under the base (m). */
  readonly foot?: number;
  readonly kind?: CastlePiece['kind'];
  readonly name?: string;
}

/** An upright wall from (x0, z0) to (x1, z1), axis aligned, with its doors and windows: one piece. */
export function castleWall(
  b: CastleBuilder,
  ...[x0, z0, x1, z1, look]: readonly [number, number, number, number, WallLook]
): void {
  const {
    thick,
    base,
    high,
    doors = [],
    windows = [],
    outer = stone,
    inner = lime,
    foot = 0,
    kind = 'wall',
    name,
    rooms = {},
  } = look;
  const { w } = b;
  const alongX = x1 - x0 > z1 - z0;
  const half = (alongX ? x1 - x0 : z1 - z0) / 2;
  const middle = alongX ? (x0 + x1) / 2 : (z0 + z1) / 2;
  const at = alongX ? { x: middle, z: z0, rot: 0 } : { x: x0, z: middle, rot: Math.PI / 2 };
  b.begin(base, at);
  if (name !== undefined) b.name(name, base);
  const outside = rooms.outer ? b.side(rooms.outer) : w;
  const inside = rooms.inner ? b.side(rooms.inner) : w;
  const t = thick / 2;
  // Turned by a quarter local x runs north.
  const along = (at: number) => (alongX ? at - middle : middle - at);
  const block = (from: number, to: number, low: number, top: number) => {
    if (to - from < 0.02) return;
    if (rooms.outer) tiled(outside, from, to, Math.max(low, 0), top, t, 1, outer);
    if (!rooms.outer || low < 0) w.box(from, to, low, rooms.outer ? 0 : top, 0, t, outer, 'f');
    if (rooms.inner) tiled(inside, from, to, Math.max(low, 0), top, -t, -1, inner);
    if (!rooms.inner || low < 0) w.box(from, to, low, rooms.inner ? 0 : top, -t, 0, inner, 'k');
    w.box(from, to, low, top, -t, t, trim, low > 0.1 ? 'rltb' : 'rlt');
    // The cap of a cut wall leaves the doors open.
    if (low < TOWN_CUT_M) cutSolid(w, to, -t, t, 0, from);
  };
  let from = -half;
  const gaps = doors
    .map(([at, width, top]) => [along(at) - width / 2, along(at) + width / 2, top] as const)
    .sort((a, c) => a[0] - c[0]);
  for (const [left, right, top] of gaps) {
    block(from, left, -foot, high);
    block(left, right, top, high);
    for (const [writer, side] of [
      [outside, 0],
      [inside, Math.PI],
    ] as const)
      writer.at(0, 0, 0, side, () => {
        const x = (side === 0 ? 1 : -1) * ((left + right) / 2);
        doorCase(writer, x, t, right - left, top);
      });
    from = right;
  }
  block(from, half, -foot, high);
  for (const window of windows) {
    const x = along(window.at);
    if (rooms.outer) outside.at(0, 0, t, 0, () => castleWindow(outside, x, window, INSIDE));
    if (rooms.inner) inside.at(0, 0, -t, Math.PI, () => castleWindow(inside, -x, window, INSIDE));
    for (const [room, side] of [
      [rooms.outer, 1],
      [rooms.inner, -1],
    ] as const) {
      if (!room) continue;
      const y = base + window.sill + window.high / 2;
      const area = window.width * window.high * 0.85;
      if (alongX)
        b.windows.push({ room, area, y, x: window.at, z: z0 + side * t, nx: 0, nz: side });
      else b.windows.push({ room, area, y, x: x0 + side * t, z: window.at, nx: side, nz: 0 });
    }
  }
  const box = alongX ? { x0, x1, z0: z0 - t, z1: z0 + t } : { x0: x0 - t, x1: x0 + t, z0, z1 };
  const on = b.hides(kind, box, 0, high, {
    base,
    openings: doors.map(([at, width, top]) => ({
      from: at - width / 2,
      to: at + width / 2,
      top: base + top,
    })),
  });
  if (windows.length === 0) return;
  // Seen along the wall its frames and sills hide whoever leans on it: they are a piece of their own, and it is them that go, not the wall. One box from
  // the first to the last, or they would come and go between two windows.
  const reach = windows.flatMap(({ at: middle, width }) => [
    middle - width / 2 - 0.26,
    middle + width / 2 + 0.26,
  ]);
  const [first, last] = [Math.min(...reach), Math.max(...reach)];
  const [low, top] = [
    Math.min(...windows.map(({ sill }) => sill)) - 0.16,
    Math.max(...windows.map(({ sill, high: tall }) => sill + tall)) + 0.17,
  ];
  for (const side of [1, -1] as const) {
    if (side > 0 ? rooms.outer : rooms.inner) continue;
    b.begin(base, at);
    for (const window of windows)
      w.at(0, 0, side * t, side > 0 ? 0 : Math.PI, () =>
        castleWindow(w, side * along(window.at), window, window.light),
      );
    const face = (alongX ? z0 : x0) + side * t;
    const [near, far] = [
      Math.min(face, face + side * SILL_M),
      Math.max(face, face + side * SILL_M),
    ];
    const frame = alongX
      ? { x0: first, x1: last, z0: near, z1: far }
      : { x0: near, x1: far, z0: first, z1: last };
    b.hides('rim', frame, low, top, { base, on });
  }
}

/** A sill stands out so far (m). */
const SILL_M = 0.2;

/** Parameter of a pane that is seen from the room (`town-material.ts`). */
const INSIDE = 0.97;

/** Dressed stones round a doorway, on the face of a wall at the depth `z`: jambs in blocks and a lintel with a key stone. */
function doorCase(w: KitWriter, x: number, z: number, width: number, top: number): void {
  w.detail(() => {
    const half = width / 2;
    const blocks = Math.round(top / 0.42);
    for (let i = 0; i < blocks; i++) {
      const [low, high] = [(top * i) / blocks + 0.012, (top * (i + 1)) / blocks - 0.012];
      const wide = i % 2 ? 0.2 : 0.32;
      const p = { ...trim, tint: shade(TRIM_STONE, 0.86 + 0.12 * chance(i, x)) };
      w.box(x - half - wide, x - half, low, high, z, z + 0.06, p, 'lf');
      w.box(x + half, x + half + wide, low, high, z, z + 0.06, p, 'rf');
    }
    w.box(x - half - 0.34, x + half + 0.34, top, top + 0.36, z, z + 0.08, trim, 'rltbf');
    w.box(x - 0.16, x + 0.16, top - 0.04, top + 0.46, z, z + 0.13, dressed, 'rltbf');
  });
}

/** One window in the frame of a face: leaded panes in a dressed stone frame with a sill. */
export function castleWindow(w: KitWriter, x: number, look: CastleWindow, light: number): void {
  const { sill, width, high, pointed = false } = look;
  const pane = paint('slate', 0x6a6257, 'glass', light);
  w.detail(() => {
    const outline = pointed
      ? archPoints(width, high - width * 0.75, high, 6, true)
      : archPoints(width, high - width * 0.18, high, 4);
    archFill(w, x, sill, 0.02, outline, pane, true);
    archBand(w, x, sill, outline, 0.17, 0.1, trim);
    // A mullion where the window is wide.
    if (width > 1) w.box(x - 0.05, x + 0.05, sill, sill + high * 0.86, 0, 0.07, trim, 'rlf');
    w.box(x - width / 2 - 0.26, x + width / 2 + 0.26, sill - 0.16, sill, 0, 0.2, trim, 'rltbf');
  });
}

export const SLATE: RoofLook = { layer: 'slate', tint: 0x64707c };
export const SHINGLES: RoofLook = { layer: 'slate', tint: 0x6b5a48 };

/** A roof with its gables; returns its shape for dormers and chimneys. Frame of the roof: the ridge runs along x, y = 0 is the wall plate. */
export function castleRoof(
  w: KitWriter,
  size: { half: number; span: number; y: number; rise: number; hip: readonly [number, number] },
  gable: Paint,
  look = SLATE,
): RoofShape {
  const { half, span, y, rise, hip } = size;
  const shape: RoofShape = {
    ...{ half, span, y, rise, eave: 0.45, sag: 0.09, look, board: WOOD_DARK },
    ...{ verge: [0.3, 0.3], hip },
  };
  gableRoof(w, shape);
  for (const end of [0, 1] as const) gableWall(w, shape, end, gable);
  return shape;
}

/** Stairs along one axis between two heights. */
export interface Flight extends Box {
  readonly axis: 'x' | 'z';
  /** Height at the western or northern end, and at the other one. */
  readonly from: number;
  readonly to: number;
  /** Lowest masonry under the steps. */
  readonly foot: number;
  /** Counted from below, the one on which one trips. */
  readonly trips?: number;
}
/** Rise of one step (m). */
const STEP_M = 0.2;

/** The steps of a flight from its western or northern end: where each begins and ends and how high it lies. The watchers built them, not the Builders: no two are alike. */
export function treadsOf(flight: Flight): { a: number; c: number; y: number }[] {
  const { x0, x1, z0, z1, axis, from, to, trips } = flight;
  const count = Math.max(1, Math.round(Math.abs(to - from) / STEP_M));
  const [start, long] = axis === 'x' ? [x0, x1 - x0] : [z0, z1 - z0];
  const edge = (k: number) => (k === 0 || k === count ? k : k + 0.2 * (chance(k, x0 + z0) - 0.5));
  return Array.from({ length: count }, (_, i) => {
    const number = to > from ? i + 1 : count - i;
    const crooked = 0.05 * (chance(i, z1) - 0.5) + (number === trips ? 0.06 : 0);
    return {
      a: start + (long * edge(i)) / count,
      c: start + (long * edge(i + 1)) / count,
      y: from + (to - from) * ((i + 0.5) / count) + crooked,
    };
  });
}

/** The grand stairs of the vestibule. */
export const GRAND_STAIRS: Flight = {
  ...{ x0: -8.7, x1: -1.5, z0: -20, z1: -16, axis: 'x', foot: 0.2 },
  ...{ from: CASTLE.walk, to: CASTLE.room, trips: TRIP_STEP },
};
