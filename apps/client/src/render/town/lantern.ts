/**
 * M6.3 town kit (docs/modules/client-town.md): the iron lanterns of Kotvín, on brackets beside the doors
 * and on the pillars of the bridge. A tapered cage of four posts with real panes between them: by day dull
 * amber glass with a dark core, at night the flame lights it (`lamp` in `town-material.ts`).
 */
import type { KitWriter, V2, V3 } from './kit-writer';
import { paint } from './kit-parts';
import { IRON } from './town-palette';

const iron = paint('plaster', IRON);
const glass = paint('plaster', 0xffd9a0, 'lamp');
const PANE: readonly V2[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

/** The cage standing on `y`: `half` = half width at its shoulder, `height` = of the panes. */
export function lanternHead(
  w: KitWriter,
  x: number,
  y: number,
  z: number,
  half: number,
  height: number,
): void {
  const foot = half * 0.66;
  const post = half * 0.13;
  const top = y + height;
  w.at(x, 0, z, 0, () => {
    w.box(-foot - 0.02, foot + 0.02, y - half * 0.3, y, -foot - 0.02, foot + 0.02, iron, 'rlbfk');
    for (let side = 0; side < 4; side++) {
      w.at(0, 0, 0, (side * Math.PI) / 2, () => {
        const pane: V3[] = [
          [-foot, y, foot],
          [foot, y, foot],
          [half, top, half],
          [-half, top, half],
        ];
        w.poly(pane, glass, 1, PANE);
        // Corner posts and a thin bar across the pane, a finger proud of the glass.
        const out = 0.012;
        for (const s of [-1, 1]) {
          const [a, b] = [s * foot, s * half];
          const inner = s * post * 2.2;
          const strip: V3[] = [
            [a - inner, y, foot + out],
            [a, y, foot + out],
            [b, top, half + out],
            [b - inner, top, half + out],
          ];
          w.poly(s > 0 ? strip : strip.reverse(), iron);
        }
        const bar = y + height * 0.7;
        const at = foot + (half - foot) * 0.7;
        w.panel(-at, at, bar - post * 0.6, bar + post * 0.6, at + out, iron);
      });
    }
    // A hipped cap with a chimney and a ball.
    w.at(0, 0, 0, Math.PI / 4, () =>
      w.revolve(
        [
          [half * 1.15, top - 0.005],
          [half * 1.95, top],
          [half * 0.3, top + half * 1.25],
        ],
        4,
        iron,
        { facets: true },
      ),
    );
    w.box(
      -half * 0.34,
      half * 0.34,
      top + half * 1.2,
      top + half * 1.62,
      -half * 0.34,
      half * 0.34,
      iron,
      'rltfk',
    );
  });
}

/** A lantern hanging from a wrought bracket (frame of the wall, `y` = foot of the panes). */
export function wallLantern(w: KitWriter, x: number, y: number): void {
  w.detail(() => {
    const [half, height, reach] = [0.115, 0.27, 0.4];
    const hook = y + height + half * 1.62;
    const t = 0.018;
    // Back plate, arm and a brace curved in two steps.
    w.box(x - 0.045, x + 0.045, hook - 0.34, hook + 0.16, 0, 0.03, iron, 'rltf');
    w.box(x - t, x + t, hook + 0.06, hook + 0.1, 0, reach + 0.1, iron, 'rltbf');
    const brace = (a: V2, b: V2) => {
      const side: V3[] = [
        [x + t, a[1], a[0]],
        [x + t, b[1], b[0]],
        [x + t, b[1] + 0.045, b[0]],
        [x + t, a[1] + 0.045, a[0]],
      ];
      w.poly([...side].reverse(), iron);
      w.poly(
        side.map((p): V3 => [x - t, p[1], p[2]]),
        iron,
      );
    };
    brace([0.02, hook - 0.28], [0.16, hook - 0.12]);
    brace([0.16, hook - 0.12], [0.3, hook + 0.05]);
    w.box(x - t, x + t, hook - 0.02, hook + 0.07, reach - t, reach + t, iron, 'rlfk');
    lanternHead(w, x, y, reach, half, height);
  });
}
