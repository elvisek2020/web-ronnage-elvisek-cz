/**
 * M6.3 town kit (docs/modules/client-town.md): the low garden walls of field stones with a coping, square
 * pillars (`wall-joints.ts` decides where they stand) and ivy over some of them.
 */
import type { KitContext } from './kit-parts';
import { paint, shade } from './kit-parts';
import type { V2, V3 } from './kit-writer';
import { LEAF, TRIM_STONE } from './town-palette';
import { PILLAR_M } from './wall-joints';

/** Half width of the cap of a pillar (m). */
const CAP_M = 0.3;

/** A low garden wall with a coping between its pillars, ivy over some of them. */
export function gardenWall(context: KitContext): void {
  const { plan, w, far } = context;
  const { width, height, hash } = plan;
  const hw = width / 2;
  const t = 0.19;
  const bottom = -context.foundation - 0.2;
  const field = paint('stone', shade(0xb1aa9b, 0.95 + 0.1 * hash(1)));
  const cap = paint('plaster', shade(TRIM_STONE, 0.94));
  const ends = plan.wallEnds ?? [
    { x: -hw + PILLAR_M, pillar: { x: -hw + PILLAR_M, z: 0 } },
    { x: hw - PILLAR_M, pillar: { x: hw - PILLAR_M, z: 0 } },
  ];
  const [x0, x1] = [ends[0].x, ends[1].x];
  w.box(x0, x1, bottom, height - 0.08, -t, t, field, 'fk', 0.95);
  // The coping stops at the face of the pillars.
  w.box(
    x0 + PILLAR_M - 0.01,
    x1 - PILLAR_M + 0.01,
    height - 0.08,
    height + 0.02,
    -t - 0.07,
    t + 0.07,
    cap,
    'tfkb',
  );
  for (const { pillar } of ends) {
    if (!pillar) continue;
    const { x, z } = pillar;
    const p = PILLAR_M;
    w.box(x - p, x + p, bottom, height + 0.24, z - p - 0.03, z + p + 0.03, field, 'rlfk', 0.98);
    w.box(
      x - CAP_M,
      x + CAP_M,
      height + 0.24,
      height + 0.34,
      z - CAP_M - 0.03,
      z + CAP_M + 0.03,
      cap,
      'rltbfk',
    );
    if (!far)
      w.at(x, height + 0.34, z, 0, () =>
        w.revolve(
          [
            [0.1, 0],
            [0.2, 0.12],
            [0.17, 0.27],
            [0, 0.36],
          ],
          8,
          cap,
        ),
      );
  }
  const span = x1 - x0 - 2 * PILLAR_M;
  if (far || hash(2) > 0.6 || span < 1.4) return;
  // Something always climbs over a garden wall: up one face and a hand's breadth down the other side.
  const s = hash(5) < 0.5 ? -1 : 1;
  const length = Math.min(span, 1.8 + 1.2 * hash(4));
  const x = (x0 + x1) / 2 + (hash(3) - 0.5) * (span - length);
  const tint = shade(LEAF, 0.9 + 0.2 * hash(6));
  const up = height + 0.05;
  w.detail(() => {
    for (const [z, param] of [
      [t + 0.085, 0],
      [t + 0.15, 0.3],
    ] as const) {
      const leaves = paint('plaster', tint, 'vine', param);
      const lift = param > 0 ? 0.05 : 0;
      // Profile across the wall: foot, coping edge, over the top, down behind it.
      const line: readonly (readonly [z: number, y: number, v: number])[] = [
        [z, 0, 0],
        [z, up + lift, 0.66],
        [-0.16, up + lift + 0.03, 0.9],
        [-t - 0.1 - lift, height - 0.22, 1.04],
      ];
      for (let i = 0; i + 1 < line.length; i++) {
        const [za, ya, va] = line[i] as readonly [number, number, number];
        const [zb, yb, vb] = line[i + 1] as readonly [number, number, number];
        const points: V3[] = [
          [x - length / 2, ya, s * za],
          [x + length / 2, ya, s * za],
          [x + length / 2, yb, s * zb],
          [x - length / 2, yb, s * zb],
        ];
        const uv: V2[] = [
          [0, va],
          [1, va],
          [1, vb],
          [0, vb],
        ];
        if (s > 0) w.poly(points, leaves, i === 0 ? [0.75, 0.75, 1, 1] : 1, uv);
        else w.poly([...points].reverse(), leaves, i === 0 ? [1, 1, 0.75, 0.75] : 1, uv.reverse());
      }
    }
  });
}
