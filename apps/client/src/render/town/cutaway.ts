/**
 * M6.3 (docs/modules/client-town.md „Kdo překáží, zprůhlední“): what a dissolved building leaves behind has
 * to say „a house stands here“, not „a terrace to walk on“ and not „a hole in the picture“. Every building
 * carries a room under its walls: a floor of worn boards, a little darker towards the walls, their inner faces
 * and a cap on the cut edge in the colour of the wall. The shader puts the cap where the cut is.
 * Surface `cut` (`town-material.ts`) is drawn only while the building fades; walls and towers are filled to
 * the cut. Frame of the building; `solid` and `round` for what has no room inside.
 */
import type { BuildingFrame, KitWriter, Paint, V2, V3 } from './kit-writer';
import { paint } from './kit-parts';
import { TOWN_CUT_M } from './types';

/** The cap is this wide (m). */
const CAP_M = 0.15;
/** Height of the edge of a round cap (m). */
const COPING_M = 0.18;
/** The boards lie this high above the ground line, so no slope of the street looks through (m). */
const FLOOR_M = 0.26;
/** The top of a plinth reaches this far under the walls (m). */
const LEDGE_M = 0.2;
/** Just under the cut, so the cap closes it. */
const TOP_M = TOWN_CUT_M - 0.01;

/** Parameter of the surface: boards, inner wall, cap. */
const floor = paint('planks', 0x6f5b47, 'cut', 0);
const inside = paint('stone', 0x978872, 'cut', 0.5);
/** Colour of cut masonry. */
const MASONRY = 0x98938a;
const capOf = (tint: number): Paint => paint('stone', tint, 'cut', 1);

const SQUARE: readonly V2[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

/** A room under four walls of colour `wall`: outer faces at ±`hw` and `z0` … `z1`, boards at `y`. */
export function cutRoom(
  w: KitWriter,
  hw: number,
  z0: number,
  z1: number,
  wall = MASONRY,
  y = FLOOR_M,
): void {
  const cap = capOf(wall);
  const [x, a, b] = [hw - CAP_M, z0 + CAP_M, z1 - CAP_M];
  if (x <= 0.2 || b - a <= 0.4) return cutSolid(w, hw, z0, z1);
  w.detail(() => {
    w.quad([-x, y, b], [x, y, b], [x, y, a], [-x, y, a], floor, 1, SQUARE);
    const inner: V3[] = [
      [-x, 0, b],
      [x, 0, b],
      [x, 0, a],
      [-x, 0, a],
    ];
    const outer: V3[] = [
      [-hw - 0.02, 0, z1 + 0.02],
      [hw + 0.02, 0, z1 + 0.02],
      [hw + 0.02, 0, z0 - 0.02],
      [-hw - 0.02, 0, z0 - 0.02],
    ];
    const lift = (p: V3, height: number): V3 => [p[0], height, p[2]];
    for (let i = 0; i < 4; i++) {
      const [p, q] = [inner[i] as V3, inner[(i + 1) % 4] as V3];
      const [r, s] = [outer[i] as V3, outer[(i + 1) % 4] as V3];
      w.quad(lift(q, y), lift(p, y), lift(p, TOP_M), lift(q, TOP_M), inside);
      w.quad(lift(r, TOP_M), lift(s, TOP_M), lift(q, TOP_M), lift(p, TOP_M), cap);
    }
  });
}

/**
 * Top of a plinth around the walls only, not across the room: a whole one looked like paving on a terrace
 * once the walls were gone.
 */
export function plinthTop(
  w: KitWriter,
  hw: number,
  z0: number,
  z1: number,
  y: number,
  stone: Paint,
  ao: number,
): void {
  const inset = LEDGE_M;
  const outer: V3[] = [
    [-hw, y, z1],
    [hw, y, z1],
    [hw, y, z0],
    [-hw, y, z0],
  ];
  const inner: V3[] = [
    [-hw + inset, y, z1 - inset],
    [hw - inset, y, z1 - inset],
    [hw - inset, y, z0 + inset],
    [-hw + inset, y, z0 + inset],
  ];
  for (let i = 0; i < 4; i++) {
    const k = (i + 1) % 4;
    w.quad(outer[i] as V3, outer[k] as V3, inner[k] as V3, inner[i] as V3, stone, ao);
  }
}

/** Masonry all through (town walls, piers): one level top. `slope` as in `BuildingFrame`: the cut is level. */
export function cutSolid(
  w: KitWriter,
  hw: number,
  z0: number,
  z1: number,
  slope: NonNullable<BuildingFrame['slope']> = 0,
  x0 = -hw,
): void {
  const at = (x: number, z: number): V3 => [x, TOP_M - slope * x, z];
  w.detail(() => w.quad(at(x0, z1), at(hw, z1), at(hw, z0), at(x0, z0), capOf(MASONRY)));
}

/** A round tower: masonry to the cut (`room` = 0) or a round room with a wall of its own. */
export function cutRound(
  w: KitWriter,
  radius: number,
  segments: number,
  room = 0,
  wall = MASONRY,
): void {
  const cap = capOf(wall);
  w.detail(() => {
    if (room <= 0) {
      // A low coping, so the stump of a tower ends like masonry and not like paper. A finger above the piers.
      w.revolve(
        [
          [radius, TOP_M - COPING_M],
          [radius, TOP_M + 0.03],
          [0, TOP_M + 0.032],
        ],
        segments,
        cap,
        { ao: (k) => (k === 0 ? 0.7 : 1) },
      );
      return;
    }
    w.revolve(
      [
        [radius, TOP_M],
        [room, TOP_M + 0.002],
      ],
      segments,
      cap,
    );
    w.revolve(
      [
        [room, TOP_M],
        [room - 0.002, FLOOR_M],
      ],
      segments,
      inside,
    );
    const boards = Array.from({ length: segments }, (_, i): V3 => {
      const t = (i / segments) * Math.PI * 2;
      return [Math.sin(t) * room, FLOOR_M, Math.cos(t) * room];
    });
    w.poly(
      boards,
      floor,
      1,
      boards.map(([x, , z]): V2 => [0.5 + (x / room) * 0.5, 0.5 + (z / room) * 0.5]),
    );
  });
}
