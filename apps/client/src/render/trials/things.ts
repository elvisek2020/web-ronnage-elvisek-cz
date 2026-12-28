/**
 * HN (docs/milestones/HN-PV1.md §11): the shapes of what hangs and stands round Nikdo: chandeliers on masts, for the top of Hláska has no ceiling, their ropes with a ring to hold,
 * and the halberds of „Zbraň ven!“. Own code, no file; colours in the vertices, one material for all of it. Pure but for the buffers of three.
 */
import type { BufferGeometry } from 'three';
import { plain } from '../figures/roofs';
import { PropSink } from '../town/prop-sink';

/** So high hangs the wheel of a chandelier, and so high it lies when it is down (m). */
export const LAMP_HANGS_M = 5.1;
export const LAMP_LIES_M = 0.34;
/** The arm over it. */
const ARM_M = 6.7;
/**
 * A mast stands beside the way from the rope to the lamp, half way and so far to the side (m): behind the rope its legs crossed the character and whoever kneels there,
 * exactly while one pulls and looks. It is outside of every ring.
 */
const MAST_ASIDE_M = 2.7;
/** Where a hand takes the rope (m), and how thick the ring there is. */
export const HAND_M = 1.25;
/** Of a halberd (m). */
export const HALBERD_M = 4.3;

const WOOD = 0x5d4630;
const DARK_WOOD = 0x3f3022;
const IRON = 0x34373a;
const BRASS = 0xb98d3e;
const WAX = 0xf3ead0;
const FLAME = 0xffc460;
const ROPE = 0xcbb489;
const RED = 0xa8322b;
const STEEL = 0xb9c3ca;

export interface MastPlace {
  readonly lamp: { readonly x: number; readonly z: number };
  readonly rope: { readonly x: number; readonly z: number };
}

const built = (sink: PropSink): BufferGeometry => plain(sink.build()!);

/** All masts of an arena in one shape, in metres of the world. */
export function mastsShape(
  places: readonly MastPlace[],
  heightAt: (x: number, z: number) => number,
): BufferGeometry {
  const sink = new PropSink();
  const middleX = places.reduce((sum, { lamp }) => sum + lamp.x, 0) / Math.max(1, places.length);
  for (const [i, { lamp, rope }] of places.entries()) {
    const [dx, dz] = [rope.x - lamp.x, rope.z - lamp.z];
    const reach = Math.hypot(dx, dz);
    // Local +z points from the rope to the lamp.
    const yaw = Math.atan2(-dx, -dz);
    const [x, z] = [rope.x, rope.z];
    sink.place(x, Math.min(heightAt(x, z), heightAt(lamp.x, lamp.z)), z, yaw, 0.2 + i * 0.13);
    const part = { noAo: true };
    // Away from the middle of the hall; local +x is world +x turned by the yaw.
    const aside = (lamp.x >= middleX ? 1 : -1) * Math.sign(Math.cos(yaw) || 1) * MAST_ASIDE_M;
    const half = reach / 2;
    sink.bar([aside, 0, half], [aside, ARM_M + 0.3, half], 0.085, WOOD, part);
    sink.cyl(0.24, 0.32, 0.24, [aside, 0.08, half], 0x7d776c, { segments: 7 });
    // The arm to the beam the rope runs along, and the two pieces that hold them.
    sink.bar([aside * 1.12, ARM_M, half], [0, ARM_M, half], 0.075, WOOD, part);
    sink.bar([aside, ARM_M - 1.5, half], [aside * 0.42, ARM_M, half], 0.045, DARK_WOOD, part);
    for (const end of [half * 0.3, half * 1.7])
      sink.bar([aside * 0.45, ARM_M, half], [0, ARM_M, end], 0.035, DARK_WOOD, part);
    sink.bar([0, ARM_M, -0.3], [0, ARM_M, reach + 0.25], 0.075, WOOD, part);
    // The rope runs along the arm over two wheels.
    for (const along of [0, reach])
      sink.cyl(0.13, 0.13, 0.05, [0, ARM_M - 0.2, along], IRON, {
        ...part,
        segments: 8,
        rot: [0, 0, Math.PI / 2],
      });
    sink.bar([0, ARM_M - 0.08, 0], [0, ARM_M - 0.08, reach], 0.022, ROPE, part, 3);
  }
  return built(sink);
}

/** The wheel at y = 0 with its candles, its chain ends 1.1 m over it. */
export function chandelierShape(): BufferGeometry {
  const sink = new PropSink();
  sink.place(0, 0, 0, 0, 0.4);
  const part = { noAo: true };
  const R = 1.08;
  const at = (i: number, r = R): [number, number] => {
    const turn = (i / 12) * Math.PI * 2;
    return [Math.sin(turn) * r, Math.cos(turn) * r];
  };
  for (let i = 0; i < 12; i += 1) {
    const [a, b] = [at(i), at(i + 1)];
    sink.bar([a[0], 0, a[1]], [b[0], 0, b[1]], 0.06, IRON, part);
    if (i % 3 === 0) {
      sink.bar([0, 0, 0], [a[0], 0, a[1]], 0.045, IRON, part);
      sink.bar([a[0] * 0.92, 0.04, a[1] * 0.92], [0, 1.1, 0], 0.018, BRASS, part, 3);
    }
    if (i % 2 === 1) continue;
    const [x, z] = at(i, R);
    sink.cyl(0.1, 0.06, 0.05, [x, 0.085, z], BRASS, part);
    sink.cyl(0.042, 0.048, 0.2, [x, 0.2, z], WAX, { ...part, segments: 6 });
    sink.blob([0.045, 0.095, 0.045], [x, 0.38, z], FLAME, { ...part, glow: 2.4 });
  }
  sink.blob([0.14, 0.17, 0.14], [0, -0.06, 0], BRASS, { ...part, detail: 1 });
  sink.cyl(0.05, 0.05, 0.1, [0, 1.1, 0], BRASS, part);
  return built(sink);
}

/** A piece of rope, its lower end at y = 0, 1 m long: it is stretched between two things. */
export function lineShape(): BufferGeometry {
  const sink = new PropSink();
  sink.place(0, 0, 0, 0, 0.6);
  sink.cyl(0.024, 0.024, 1, [0, 0.5, 0], ROPE, { noAo: true, segments: 5, open: true });
  return built(sink);
}

/** Where the wheel is over which a rope comes down (m over the ground). */
export const WHEEL_M = ARM_M - 0.2;

/** What a hand takes at the end of a rope; y = 0 is where the rope begins. */
export function handleShape(): BufferGeometry {
  const sink = new PropSink();
  sink.place(0, 0, 0, 0, 0.8);
  const part = { noAo: true };
  // A wooden ring as wide as two hands, a red knot over it and a tassel below: seen from the height of the camera.
  for (let i = 0; i < 10; i += 1) {
    const [a, b] = [i, i + 1].map((n) => (n / 10) * Math.PI * 2) as [number, number];
    sink.bar(
      [Math.sin(a) * 0.21, -0.22 + Math.cos(a) * 0.21, 0],
      [Math.sin(b) * 0.21, -0.22 + Math.cos(b) * 0.21, 0],
      0.042,
      BRASS,
      part,
    );
  }
  sink.blob([0.12, 0.13, 0.12], [0, 0.07, 0], RED, { ...part, detail: 1 });
  sink.cyl(0.035, 0.1, 0.34, [0, -0.6, 0], RED, { ...part, segments: 7 });
  return built(sink);
}

/** One halberd: it turns round y = 0, its point is up. */
export function halberdShape(): BufferGeometry {
  const sink = new PropSink();
  sink.place(0, 0, 0, 0, 0.9);
  const part = { noAo: true };
  const top = HALBERD_M - 0.62;
  sink.cyl(0.038, 0.045, top + 0.5, [0, (top - 0.5) / 2, 0], DARK_WOOD, { ...part, segments: 6 });
  sink.cyl(0.001, 0.055, 0.62, [0, top + 0.31, 0], STEEL, { ...part, segments: 4 });
  sink.box(0.02, 0.36, 0.4, [0, top - 0.12, 0.2], STEEL, part);
  sink.box(0.022, 0.46, 0.06, [0, top - 0.12, 0.41], 0xe4ebef, part);
  sink.cyl(0.001, 0.06, 0.3, [0, top - 0.1, -0.2], STEEL, {
    ...part,
    segments: 4,
    rot: [-Math.PI / 2, 0, 0],
  });
  sink.cyl(0.055, 0.03, 0.24, [0, top - 0.42, 0], RED, { ...part, segments: 6 });
  return built(sink);
}
