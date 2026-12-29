/**
 * H1 (docs/modules/client-castle.md „Vyhlídka“): the terrace on the northern wall over Bílá stužka. It takes the place of one stretch of the wall, so the way round
 * the battlements goes over it. Its parapet is a balustrade no higher than a hand on a hip: nothing of it ever has to give way before the camera, and
 * whoever sits on the bench sees the water through it. Local metres round the middle of the court, y over it, as in ./castle-masonry.
 */
import { CASTLE, CASTLE_FURNITURE } from '@ronnage/shared';
import {
  chance,
  dressed,
  oak,
  paving,
  rubble,
  stone,
  trim,
  type CastleBuilder,
} from './castle-builder';
import { bench, darkWood } from './castle-pieces';
import { cutSolid } from './cutaway';
import { ivy } from './ivy';
import { archBand, archPoints, bays, paint, stringCourse } from './kit-parts';
import type { KitWriter, V2 } from './kit-writer';
import { lanternHead } from './lantern';
import { TOWN_CUT_M } from './types';

const { x: CX, z: CZ, halfZ: HZ, walk: WALK } = CASTLE;
/** Middle line along the wall, half the width, and how far it stands out of the middle line of the wall (m). */
const MIDDLE = 11.9;
const HALF = 5.5;
const FRONT = -HZ - 8;
/** The corners over the drop are cut off so far (m). */
const CUT_X = 2.2;
const CUT_Z = 2.4;
/** Masonry reaches so far into the rock (m). */
const DEEP_M = 1.4;
const RAIL_HIGH_M = 0.92;
const RAIL_M = 0.38;
/** Two lanterns on the piers where the terrace leaves the wall. */
export const TERRACE_LANTERNS = [-1, 1].map((side) => ({
  ...{ x: MIDDLE + side * (HALF - 0.1), y: WALK + 1.75, z: -HZ - 2.2 },
}));

/** Corners from the western end at the wall round to the eastern one. */
const OUTLINE: readonly V2[] = [
  [MIDDLE - HALF, -HZ - 1.9],
  [MIDDLE - HALF, FRONT + CUT_Z],
  [MIDDLE - HALF + CUT_X, FRONT],
  [MIDDLE + HALF - CUT_X, FRONT],
  [MIDDLE + HALF, FRONT + CUT_Z],
  [MIDDLE + HALF, -HZ - 1.9],
];

/** Draws every side in its own frame: x along it, z out of the terrace, `half` = half its length. */
function sides(w: KitWriter, draw: (half: number, k: number) => void): void {
  for (let k = 0; k + 1 < OUTLINE.length; k++) {
    const [[ax, az], [bx, bz]] = [OUTLINE[k]!, OUTLINE[k + 1]!];
    const length = Math.hypot(bx - ax, bz - az);
    const [nx, nz] = [(bz - az) / length, -(bx - ax) / length];
    w.at((ax + bx) / 2, 0, (az + bz) / 2, Math.atan2(nx, nz), () => draw(length / 2, k));
  }
}

/** The stretch of the wall behind the terrace, without battlements: `from` … `to` along the northern wall. */
function wall(b: CastleBuilder, from: number, to: number): void {
  const { w } = b;
  const [inner, outer] = [-HZ + 2, -HZ - 2];
  b.begin();
  w.box(from, to, -0.6, WALK, outer, inner, stone, 'rlfk', 0.85);
  w.quad([from, WALK, inner], [to, WALK, inner], [to, WALK, outer], [from, WALK, outer], paving);
  w.at((from + to) / 2, 0, -HZ, 0, () => cutSolid(w, (to - from) / 2, -2, 2));
  w.detail(() => {
    w.at(0, 0, inner, 0, () => stringCourse(w, from, to, WALK - 0.12, 0.18, 0.12, 0xb0aea6));
    const [middle, half, rail] = [(from + to) / 2, (to - from) / 2, inner - 0.14];
    for (const at of bays(half, Math.round(half)))
      w.box(
        ...([middle + at - 0.06, middle + at + 0.06, WALK, WALK + 0.9] as const),
        ...([rail - 0.06, rail + 0.06, oak, 'rltfk'] as const),
      );
    w.box(from, to, WALK + 0.82, WALK + 0.92, rail - 0.05, rail + 0.05, oak, 'tbfk');
  });
  b.hides('mass', { x0: from, x1: to, z0: outer, z1: inner }, TOWN_CUT_M, WALK);
}

/** Box of a rail or plinth along a side, its outer face `out` metres over the masonry. */
function course(
  w: KitWriter,
  half: number,
  [low, high]: V2,
  out: number,
  thick: number,
  p: typeof stone,
): void {
  w.box(-half - out * 0.4, half + out * 0.4, low, high, out - thick, out, p, 'rltbfk');
}

export function terrace(b: CastleBuilder, from: number, to: number): void {
  wall(b, from, to);
  const { w } = b;
  // One piece with everything on it: whoever stands lower and looks through it sees none of its things hang in the air.
  b.begin();
  b.name('terrace');
  sides(w, (half, k) => {
    // A battered foot in the rock, dressed stone over it, a lip that carries the balustrade.
    w.quad(
      ...([
        [-half - 0.2, -DEEP_M, 0.5],
        [half + 0.2, -DEEP_M, 0.5],
        [half, 1, 0],
        [-half, 1, 0],
      ] as const),
      ...([rubble, [0.7, 0.7, 1, 1]] as const),
    );
    w.panel(-half, half, 1, WALK, 0, stone, 1, 0.8);
    w.box(-half - 0.08, half + 0.08, WALK - 0.18, WALK + 0.02, -0.5, 0.2, trim, 'rltbf');
    // Balustrade: a plinth, little pillars, a coping broad enough for two elbows.
    course(w, half, [WALK, WALK + 0.34], 0.06, RAIL_M, dressed);
    course(w, half, [WALK + RAIL_HIGH_M - 0.14, WALK + RAIL_HIGH_M], 0.12, RAIL_M + 0.12, trim);
    w.detail(() => {
      for (const at of bays(half, Math.max(2, Math.round((2 * half) / 0.62))))
        w.box(
          ...([at - 0.1, at + 0.1, WALK + 0.34, WALK + RAIL_HIGH_M - 0.14] as const),
          ...([-0.23, -0.03, trim, 'rlfk'] as const),
        );
      for (const at of bays(half, Math.round(half * 2)))
        w.box(at - 0.13, at + 0.13, WALK - 0.66, WALK - 0.18, 0, 0.17, trim, 'rlfb', 0.8);
      stringCourse(w, -half - 0.04, half + 0.04, 0.92, 0.16, 0.08, 0xaba69a);
      if (k === 2) {
        const arch = archPoints(1.9, 1.5, 2.9, 7);
        for (const x of [-1.7, 1.7]) archBand(w, x, 1.1, arch, 0.26, 0.09, trim);
      }
      if (k === 0 || k === 3)
        ivy(w, { x0: -half + 0.2, x1: half * 0.7, top: 4.3 }, -1, 4.3, [], (salt) =>
          chance(k + 40, salt),
        );
    });
    // A pillar wherever two sides meet.
    if (k + 2 < OUTLINE.length)
      w.box(-half - 0.24, -half + 0.24, WALK, WALK + 1.12, -0.42, 0.14, dressed, 'rltfk');
  });
  const top = OUTLINE.map(([x, z]) => [x, WALK + 0.005, z] as const);
  w.poly(top.reverse(), paving);
  w.at(MIDDLE, 0, 0, 0, () => {
    cutSolid(w, HALF, FRONT + CUT_Z, -HZ - 2);
    cutSolid(w, HALF - CUT_X, FRONT, FRONT + CUT_Z);
  });
  const box = { x0: MIDDLE - HALF, x1: MIDDLE + HALF, z0: FRONT, z1: -HZ - 2 };
  b.hides('mass', box, TOWN_CUT_M, WALK);

  // Piers with lanterns where the battlements of the wall end.
  for (const { x, y, z } of TERRACE_LANTERNS) {
    const out = Math.sign(x - MIDDLE);
    const [a, c] = [x - 0.28 + Math.min(out * 0.42, 0), x + 0.28 + Math.max(out * 0.42, 0)];
    w.box(a, c, WALK - 0.1, y - 0.55, z - 0.28, z + 0.3, dressed, 'rltfk');
    w.box(a - 0.06, c + 0.06, y - 0.55, y - 0.44, z - 0.34, z + 0.36, trim, 'rltbfk');
    w.detail(() => lanternHead(w, x, y - 0.44, z, 0.16, 0.36));
  }
  const seat = CASTLE_FURNITURE.find(({ id }) => id === 'terrace_bench')!;
  w.at((seat.x0 + seat.x1) / 2 - CX, WALK, (seat.z0 + seat.z1) / 2 - CZ, Math.PI, () => {
    bench(w, 1.3, 0.24, 0.46);
    w.box(-1.3, 1.3, 0.68, 0.94, -0.26, -0.2, paint('beam', 0x6f5237), 'rltbfk');
    for (const at of [-1.16, 1.16])
      w.box(at - 0.04, at + 0.04, 0.4, 0.99, -0.28, -0.19, darkWood, 'rltfk');
  });
  // Troughs of rosemary and pinks in the two corners.
  for (const s of [-1, 1]) {
    const [x, z] = [MIDDLE + s * (HALF - 1.55), FRONT + 1.65];
    w.at(x, WALK, z, -s * Math.atan2(CUT_Z, CUT_X), () => flowers(w, s));
  }
}

const LEAVES: readonly V2[] = [
  [0.1, 0.02],
  [0.9, 0.02],
  [0.9, 0.95],
  [0.1, 0.95],
];

function flowers(w: KitWriter, seed: number): void {
  w.box(-0.85, 0.85, 0, 0.52, -0.3, 0.3, dressed, 'rlfk');
  w.box(-0.92, 0.92, 0.46, 0.56, -0.36, 0.36, trim, 'rltfk');
  w.detail(() => {
    for (let i = 0; i < 9; i++) {
      const tint = [0xd9a0ae, 0x6f8f43, 0xe9e4d6][i % 3]!;
      const p = paint('plaster', tint, 'vine', 1);
      const size = 0.42 + 0.14 * chance(seed + 7, i);
      w.at(-0.72 + 0.18 * i, 0.5, 0.14 * (chance(i, seed + 7) - 0.5), chance(i, 3) * 3, () => {
        for (const turn of [0, Math.PI / 2, Math.PI, Math.PI * 1.5])
          w.at(0, 0, 0, turn, () =>
            w.poly(
              [
                [-size * 0.6, 0, 0],
                [size * 0.6, 0, 0],
                [size * 0.6, size, 0],
                [-size * 0.6, size, 0],
              ],
              p,
              [0.65, 0.65, 1, 1],
              LEAVES,
            ),
          );
      });
    }
  });
}
