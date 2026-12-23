/**
 * M6.3 (docs/modules/client-town-life.md): the animals that sit still enough to be props: pigeons on
 * the square, gulls on the bollards of the quay and the cats of the garden walls. They live in the one
 * geometry of the small props, so they cost no draw call; pecking and tail flicks are the shared town
 * motion. Every function draws into the current prop frame of the sink.
 */
import type { Point, PropSink } from './prop-sink';
import type { TownMotion } from './town-animation';

/** (x, z) of a point `ahead` metres in front and `aside` metres to the right of a turned animal. */
const turned = (x: number, z: number, yaw: number) => (aside: number, ahead: number) =>
  [
    x + aside * Math.cos(yaw) + ahead * Math.sin(yaw),
    z - aside * Math.sin(yaw) + ahead * Math.cos(yaw),
  ] as const;

const PIGEONS = [0x7f8796, 0x99a0ab, 0x6c7384, 0xd8d6d2, 0x8a7568] as const;

/** A pigeon about 30 cm long; `r` gives its tone, whether it pecks and its rhythm. */
export function pigeon(
  s: PropSink,
  x: number,
  z: number,
  yaw: number,
  r: (salt: number) => number,
): void {
  const at = turned(x, z, yaw);
  const tone = PIGEONS[Math.floor(r(1) * PIGEONS.length)] ?? PIGEONS[0];
  const p = (aside: number, y: number, ahead: number): Point => {
    const [px, pz] = at(aside, ahead);
    return [px, y, pz];
  };
  const quiet = { noAo: true } as const;
  s.blob([0.07, 0.068, 0.135], p(0, 0.13, 0), tone, { ...quiet, rot: [-0.25, yaw, 0] });
  s.bar(p(0, 0.13, -0.1), p(0, 0.11, -0.25), 0.035, 0x565d6b, quiet, 3);
  for (const side of [-0.025, 0.025])
    s.bar(p(side, 0, 0.01), p(side, 0.08, 0), 0.008, 0xb5523f, quiet, 3);
  const pecks = r(2) < 0.55;
  const motion: TownMotion = {
    kind: 'swing',
    amount: pecks ? 0.75 : 0.18,
    speed: pecks ? 2.2 + r(3) * 1.6 : 1.1,
    phase: r(4) * 6.28,
    pivot: p(0, 0.17, 0.08),
    axis: [Math.cos(yaw), 0, -Math.sin(yaw)],
  };
  const head = { ...quiet, motion };
  s.bar(p(0, 0.15, 0.07), p(0, 0.24, 0.12), 0.032, 0x4c7a6c, head, 4);
  s.blob([0.036, 0.036, 0.042], p(0, 0.26, 0.13), 0x5c6678, { ...head, detail: -1 });
  s.bar(p(0, 0.255, 0.16), p(0, 0.24, 0.2), 0.01, 0xd8a24a, head, 3);
}

/** A flock of six to eight around the origin of the prop, everybody looking somewhere else. */
export function pigeonFlock(s: PropSink, r: (salt: number) => number): void {
  const count = 6 + Math.floor(r(90) * 3);
  for (let i = 0; i < count; i++) {
    const a = i * 2.4 + r(100 + i) * 0.7;
    const q = 0.35 + 1.05 * Math.sqrt((i + 0.5) / count);
    pigeon(s, Math.sin(a) * q, Math.cos(a) * q, r(120 + i) * 6.28, (salt) =>
      r(200 + i * 10 + salt),
    );
  }
}

/** A herring gull standing at `at` (its feet), about 45 cm long. */
export function sittingGull(s: PropSink, at: Point, yaw: number): void {
  const spot = turned(at[0], at[2], yaw);
  const p = (aside: number, y: number, ahead: number): Point => {
    const [x, z] = spot(aside, ahead);
    return [x, at[1] + y, z];
  };
  const o = { noAo: true } as const;
  for (const side of [-0.035, 0.035])
    s.bar(p(side, 0, 0.02), p(side, 0.12, 0), 0.011, 0xe0a04a, o, 3);
  s.blob([0.1, 0.095, 0.2], p(0, 0.21, 0), 0xf4f3ef, { ...o, detail: 1, rot: [-0.22, yaw, 0] });
  s.blob([0.108, 0.06, 0.19], p(0, 0.255, -0.05), 0x9aa5ae, { ...o, rot: [-0.18, yaw, 0] });
  s.bar(p(0, 0.23, -0.17), p(0, 0.2, -0.33), 0.035, 0x2c2f36, o, 3);
  s.bar(p(0, 0.27, 0.13), p(0, 0.38, 0.19), 0.052, 0xf4f3ef, o, 5);
  s.blob([0.055, 0.055, 0.068], p(0, 0.41, 0.2), 0xf7f6f2, o);
  s.bar(p(0, 0.405, 0.25), p(0, 0.385, 0.33), 0.016, 0xe2a033, o, 3);
}

/** A cat lying on a wall at `at` (the coping under its belly), its tail hanging down and flicking. */
export function lyingCat(s: PropSink, at: Point, yaw: number, r: (salt: number) => number): void {
  const spot = turned(at[0], at[2], yaw);
  const p = (aside: number, y: number, ahead: number): Point => {
    const [x, z] = spot(aside, ahead);
    return [x, at[1] + y, z];
  };
  const fur = [0xc47f3e, 0x4a4540, 0x8d8378][Math.floor(r(1) * 3)] ?? 0xc47f3e;
  const o = { noAo: true } as const;
  s.blob([0.105, 0.1, 0.25], p(0, 0.1, 0), fur, { ...o, detail: 1, rot: [0, yaw, 0] });
  s.blob([0.11, 0.11, 0.12], p(0, 0.11, -0.14), fur, { ...o, rot: [0, yaw, 0] });
  s.blob([0.082, 0.078, 0.08], p(0, 0.2, 0.27), fur, { ...o, detail: 1 });
  for (const side of [-0.045, 0.045])
    s.bar(p(side, 0.25, 0.27), p(side * 1.25, 0.32, 0.265), 0.024, fur, o, 3);
  s.blob([0.035, 0.028, 0.03], p(0, 0.18, 0.345), 0xefe6d8, { ...o, detail: -1 });
  for (const side of [-0.05, 0.05])
    s.bar(p(side, 0.03, 0.18), p(side, 0.025, 0.36), 0.026, fur, o, 4);
  const root = p(0.06, 0.08, -0.24);
  const motion: TownMotion = {
    kind: 'swing',
    amount: 0.35,
    speed: 1.3,
    phase: r(2) * 6,
    pivot: root,
    axis: [Math.sin(yaw), 0, Math.cos(yaw)],
  };
  s.bar(root, p(0.16, -0.08, -0.27), 0.024, fur, { ...o, motion }, 4);
  s.bar(p(0.16, -0.08, -0.27), p(0.17, -0.26, -0.22), 0.02, fur, { ...o, motion }, 4);
}
