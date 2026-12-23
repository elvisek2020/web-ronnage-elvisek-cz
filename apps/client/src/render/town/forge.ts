/**
 * M6.3 town kit (docs/modules/client-town.md): the forge of the smithy. A walled hearth with a real recess:
 * a bed of coals, crossed cards of flames, a back wall and cheeks lit by the fire and a hood with an iron
 * rim that runs up into the big stack. `ember` in `town-material.ts` draws coals, flames and the lit stones.
 */
import type { KitContext } from './kit-parts';
import { paint } from './kit-parts';
import type { V2, V3 } from './kit-writer';
import { IRON } from './town-palette';

/** What the `ember` shader draws: lit stones, flames, coals. */
const LIT = paint('plaster', 0x9a8f80, 'ember', 0.1);
const FLAME = paint('plaster', 0xff7a22, 'ember', 0.5);
const COALS = paint('plaster', 0xff7a22, 'ember', 1);
const UNIT: readonly V2[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

/** Height of the hearth and of the mouth of the hood (m); half width and depth of the recess. */
const TOP = 0.84;
const HOOD = 2.02;
const HALF = 0.98;
const DEEP = 1.25;

/** The forge standing against the wall z = `wall`, centred at `x` (frame of the building). */
export function smithyForge(context: KitContext, x: number, wall: number): void {
  const { w, far } = context;
  const soot = paint('stone', 0x6d665d);
  const cap = paint('stone', 0x8a8378);
  const iron = paint('plaster', IRON);
  const outer = HALF + 0.32;
  w.at(x, 0, wall, 0, () => {
    // Base with a stoking hole, a worn slab around the fire.
    w.box(-outer, outer, -0.3, TOP - 0.12, 0, DEEP, soot, 'rlf');
    w.box(-outer - 0.05, -HALF, TOP - 0.12, TOP + 0.1, 0, DEEP + 0.06, cap, 'rltf');
    w.box(HALF, outer + 0.05, TOP - 0.12, TOP + 0.1, 0, DEEP + 0.06, cap, 'rltf');
    w.box(-HALF, HALF, TOP - 0.12, TOP + 0.1, DEEP - 0.2, DEEP + 0.06, cap, 'tfk');
    // Cheeks carry the hood; their inner faces and the back wall glow.
    for (const s of [-1, 1]) {
      const [a, b] = [s * HALF, s * outer];
      w.box(Math.min(a, b), Math.max(a, b), TOP + 0.1, HOOD, 0, 0.72, soot, 'rltf', 0.9);
      const inner: V3[] = [
        [a - s * 0.005, TOP - 0.1, 0.72],
        [a - s * 0.005, TOP - 0.1, 0],
        [a - s * 0.005, HOOD, 0],
        [a - s * 0.005, HOOD, 0.72],
      ];
      if (s < 0) w.poly(inner, LIT, 1, UNIT);
      else
        w.poly([...inner].reverse(), LIT, 1, [
          [0, 1],
          [1, 1],
          [1, 0],
          [0, 0],
        ]);
    }
    w.decal(-HALF, HALF, TOP - 0.1, HOOD + 0.25, 0.02, LIT);
    // The bed of coals, heaped towards the back.
    w.quad(
      [-HALF, TOP - 0.02, DEEP - 0.2],
      [HALF, TOP - 0.02, DEEP - 0.2],
      [HALF, TOP + 0.13, 0.35],
      [-HALF, TOP + 0.13, 0.35],
      COALS,
      1,
      UNIT,
    );
    w.quad(
      [-HALF, TOP + 0.13, 0.35],
      [HALF, TOP + 0.13, 0.35],
      [HALF, TOP + 0.04, 0.02],
      [-HALF, TOP + 0.04, 0.02],
      COALS,
      1,
      UNIT,
    );
    // Flames: one broad card along the wall and two across it, seen from both sides.
    w.detail(() => {
      const cards = far ? ([[0, 0, 0.62, 0.95]] as const) : FLAMES;
      for (const [cx, yaw, half, height] of cards) {
        w.at(cx, TOP + 0.05, 0.42, yaw, () => {
          w.decal(-half, half, 0, height, 0, FLAME);
          w.at(0, 0, 0, Math.PI, () => w.decal(-half, half, 0, height, 0, FLAME));
        });
      }
    });
    // Hood: a pyramid of sooty plaster over an iron rim.
    const hood = paint('plaster', 0x5a534b);
    const [lip, neck] = [outer + 0.06, 0.6];
    const front = DEEP + 0.06;
    const up = 3.65;
    w.box(-lip, lip, HOOD - 0.02, HOOD + 0.12, 0, front, iron, 'rlfb', 0.9);
    w.quad(
      [-lip, HOOD + 0.12, front],
      [lip, HOOD + 0.12, front],
      [neck, up, 0.75],
      [-neck, up, 0.75],
      hood,
      [0.95, 0.95, 0.75, 0.75],
    );
    for (const s of [-1, 1]) {
      const side: V3[] = [
        [s * lip, HOOD + 0.12, front],
        [s * lip, HOOD + 0.12, 0],
        [s * neck, up, 0],
        [s * neck, up, 0.75],
      ];
      w.poly(s > 0 ? side : side.reverse(), hood, 0.75);
    }
    if (far) return;
    // Tongs and a poker lean on the cheek, a bellows beam ends in the wall.
    for (const [px, tilt] of [
      [outer + 0.16, 0.1],
      [outer + 0.3, 0.16],
    ] as const)
      w.strut(px, 0.02, px - tilt, 1.35, 0.045, DEEP - 0.35, 0.045, iron, true);
  });
}

/** Cards of flames: x, yaw, half width, height. */
const FLAMES = [
  [0, 0, 0.62, 0.98],
  [-0.24, 0.95, 0.42, 0.78],
  [0.27, -0.95, 0.4, 0.86],
] as const;
