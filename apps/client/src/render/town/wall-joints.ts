/**
 * M6.3 town kit (docs/modules/client-town.md): where the pieces of the garden walls meet. The map writes a
 * wall in pieces of about four metres; two pieces share ONE pillar in the corner or in the middle of the run
 * instead of standing two of them into each other. Pure (tested).
 */
import type { MapProp } from '@ronnage/content-schema';
import { propSize } from '../props';

/** Half width of a pillar (m). */
export const PILLAR_M = 0.24;
/** Ends of two pieces closer than this (m) belong to one pillar. */
const JOIN_M = 0.75;

/** One end of a piece in its own frame: where the stones stop and the pillar it draws (if any). */
export interface WallEnd {
  readonly x: number;
  readonly pillar: { readonly x: number; readonly z: number } | null;
}

/** Both ends (−x, +x) of every garden wall of `walls`, in the frame of the piece. Pure. */
export function wallJoints(
  walls: readonly MapProp[],
): ReadonlyMap<MapProp, readonly [WallEnd, WallEnd]> {
  const ends = walls.flatMap((prop) => {
    const hw = propSize(prop).width / 2;
    const [cos, sin] = [Math.cos(prop.rot), Math.sin(prop.rot)];
    return ([-1, 1] as const).map((side) => ({
      prop,
      side,
      cos,
      sin,
      x: prop.x + side * hw * cos,
      z: prop.z - side * hw * sin,
      /** Set when an earlier end carries the pillar of this one. */
      at: null as { x: number; z: number } | null,
      owner: true,
    }));
  });
  ends.forEach((a, i) => {
    if (a.at) return;
    const group = ends.filter(
      (b, k) => k >= i && !b.at && b.prop !== a.prop && Math.hypot(a.x - b.x, a.z - b.z) < JOIN_M,
    );
    // Lone ends keep their pillar inside the piece; two crossing pieces meet where their axes do.
    const turned = group.find((b) => Math.abs(a.cos * b.cos + a.sin * b.sin) < 0.5);
    const own = { x: a.x - a.side * PILLAR_M * a.cos, z: a.z + a.side * PILLAR_M * a.sin };
    let at = own;
    if (turned) {
      // The corner: along a's axis to the axis of the other piece.
      const t = (turned.x - a.x) * a.cos - (turned.z - a.z) * a.sin;
      at = { x: a.x + t * a.cos, z: a.z - t * a.sin };
    } else if (group[0]) at = { x: (a.x + group[0].x) / 2, z: (a.z + group[0].z) / 2 };
    a.at = at;
    for (const b of group) {
      b.at = at;
      b.owner = false;
    }
  });
  const out = new Map<MapProp, readonly [WallEnd, WallEnd]>();
  for (const prop of walls) {
    const [left, right] = ends
      .filter((end) => end.prop === prop)
      .map(({ at, owner, cos, sin }): WallEnd => {
        const [dx, dz] = [(at?.x ?? 0) - prop.x, (at?.z ?? 0) - prop.z];
        const local = { x: dx * cos - dz * sin, z: dx * sin + dz * cos };
        return { x: local.x, pillar: owner ? local : null };
      });
    if (left && right) out.set(prop, [left, right]);
  }
  return out;
}
