/**
 * M6.4 (docs/milestones/M6.4.md §7, docs/modules/client-town-life.md): the standing stones of Vraní kruh are not cut
 * by anybody: each is a sheaf of six-sided basalt columns the wind has left, pale with lichen on its heads. On some
 * of them sits a raven (`gulls.ts` lets others circle above). Builder like those of `small-props.ts`; every column
 * stays inside the disc the map blocks (0.6 m × scale).
 */
import { CylinderGeometry, type BufferGeometry } from 'three';
import type { HarbourFrame } from './harbour-props';
import type { Point, PropSink } from './prop-sink';

const TONES = [0x7d858e, 0x6c747d, 0x8a9197, 0x747a80] as const;
const HEAD = 0xaeb1a8;
const LICHEN = 0xa89a62;
const JOINT = 0x565d65;
const FEATHER = 0x2b2e38;
const FEATHER_LIGHT = 0x454b5c;

/** A six-sided column with flat faces and a head broken at a slant. */
function column(radius: number, height: number, slant: number, turn: number): BufferGeometry {
  const geometry = new CylinderGeometry(radius * 0.97, radius, height, 6, 1).toNonIndexed();
  geometry.rotateY(turn);
  geometry.translate(0, height / 2, 0);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    if (position.getY(i) < height * 0.5) continue;
    position.setY(i, position.getY(i) + position.getX(i) * slant);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Whether a raven sits on the stone; the same answer for the ground crew that lets others fly. */
const hasRaven = (r: (salt: number) => number): boolean => r(7) < 0.62;

export function basaltSheaf(f: HarbourFrame): void {
  const { s, far, r } = f;
  // The footprint is the disc of the map, not the box of the prop.
  const reach = f.w / 2;
  const q = reach * 0.36;
  // One in the middle, six around it: a honeycomb.
  const seats: ReadonlyArray<readonly [number, number]> = [
    [0, 0],
    ...Array.from({ length: 6 }, (_, i): readonly [number, number] => {
      const a = (i / 6) * Math.PI * 2;
      return [Math.sin(a) * q * 1.72, Math.cos(a) * q * 1.72];
    }),
  ];
  let top = 0;
  seats.forEach(([x, z], i) => {
    if (i > 0 && r(20 + i) < 0.14) return;
    const h = f.h * (i === 0 ? 1 : 0.34 + 0.56 * r(30 + i));
    if (i === 0) top = h;
    const tone = TONES[Math.floor(r(40 + i) * TONES.length)] ?? TONES[0];
    const lichen = r(50 + i);
    s.add(
      column(q, h, (r(60 + i) - 0.5) * 0.5, Math.PI / 6).translate(x, 0, z),
      // Six sides (six corners each), then the head, then the foot nobody sees.
      Array.from({ length: 72 }, (_, k) =>
        k >= 36 ? (lichen < 0.35 ? LICHEN : HEAD) : Math.floor(k / 6) % 2 ? tone : tone - 0x080808,
      ),
      { shade: 0.9 + 0.2 * r(70 + i) },
    );
    // The joints that cut a column into drums.
    if (far) return;
    const drums = Math.floor(h / 1.15);
    for (let k = 1; k <= drums; k++) {
      const y = k * 1.15 + (r(80 + i * 9 + k) - 0.5) * 0.4;
      if (y > h - 0.4) break;
      s.cyl(q * 1.012, q * 1.012, 0.045, [x, y, z], JOINT, {
        segments: 6,
        open: true,
        rot: [0, Math.PI / 6, 0],
        noAo: true,
      });
    }
  });
  if (!far) {
    // A broken drum leans at the foot.
    const a = r(8) * Math.PI * 2;
    s.add(
      column(q * 0.9, 0.5, 0.3, 0)
        .rotateZ(0.5)
        .translate(Math.sin(a) * q * 1.7, 0.02, Math.cos(a) * q * 1.7),
      TONES[1],
    );
  }
  if (hasRaven(r)) raven(s, [0, top - 0.02, 0], r(9) * Math.PI * 2, r);
}

/** A raven, 60 cm from beak to tail, that turns its head now and then. */
function raven(s: PropSink, at: Point, yaw: number, r: (salt: number) => number): void {
  const p = (aside: number, up: number, ahead: number): Point => [
    at[0] + aside * Math.cos(yaw) + ahead * Math.sin(yaw),
    at[1] + up,
    at[2] - aside * Math.sin(yaw) + ahead * Math.cos(yaw),
  ];
  const quiet = { noAo: true } as const;
  s.blob([0.13, 0.13, 0.25], p(0, 0.24, 0), FEATHER, { ...quiet, rot: [-0.45, yaw, 0] });
  s.blob([0.145, 0.09, 0.22], p(0, 0.28, -0.05), FEATHER_LIGHT, { ...quiet, rot: [-0.4, yaw, 0] });
  s.bar(p(0, 0.2, -0.17), p(0, 0.07, -0.42), 0.06, FEATHER, quiet, 4);
  for (const side of [-0.05, 0.05])
    s.bar(p(side, 0, 0.03), p(side, 0.16, 0), 0.014, 0x1c1d22, quiet, 3);
  const head = {
    ...quiet,
    motion: {
      kind: 'swing',
      amount: 0.45,
      speed: 0.7 + r(10) * 0.5,
      phase: r(11) * 6.28,
      pivot: p(0, 0.38, 0.13),
      axis: [0, 1, 0],
    },
  } as const;
  s.blob([0.09, 0.09, 0.11], p(0, 0.44, 0.17), FEATHER, head);
  s.bar(p(0, 0.43, 0.24), p(0, 0.4, 0.38), 0.03, 0x14151a, head, 4);
}
