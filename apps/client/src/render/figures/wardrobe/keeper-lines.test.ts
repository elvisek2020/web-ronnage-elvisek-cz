/**
 * R2.4 (docs/modules/client-armour.md): the lines of light of the last keeper's clothes are whole. A line that sinks into the cloth under it, or a
 * sleeve that comes through the cape, breaks the one thing the set is known by.
 */
import {
  AnimationMixer,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  type Bone,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Raycaster,
  Skeleton,
  SkinnedMesh,
  Vector3,
} from 'three';
import { describe, expect, it } from 'vitest';
import { resolveLook } from '../appearance-render';
import { characterClips } from '../character-clips';
import { loadCharacterAssets } from '../character-figure';
import { bodyRig } from './body-rig';
import type { Piece } from './piece';
import { piecesOfWorn } from './pieces';
import { hasContent, shippedCatalogs, shippedRegistry } from './shipped-fixture';

const MAGE = 'class.rune_mage';
const ROBE = 'keeper_cowl,keeper_robe,keeper_leggings,keeper_gloves,keeper_boots';

type Triangle = readonly [number, number, number];

/** Corners of the piece in metres, as the bones stand now. */
function cornersOf({ geometry, joints, inverses }: Piece, bones: ReadonlyMap<string, Bone>) {
  const mesh = new SkinnedMesh(geometry);
  const own = joints.map((name) => bones.get(name)!);
  mesh.bind(new Skeleton(own, [...inverses]), new Matrix4());
  return Array.from({ length: geometry.getAttribute('position').count }, (_, i) =>
    mesh.getVertexPosition(i, new Vector3()),
  );
}

const trianglesOf = ({ geometry }: Piece): Triangle[] => {
  const index = geometry.index!.array;
  return Array.from({ length: index.length / 3 }, (_, i): Triangle => {
    return [index[i * 3]!, index[i * 3 + 1]!, index[i * 3 + 2]!];
  });
};

/** All triangles joined to `first` by corners at the same place: one sheet of cloth with its edge. */
function sheetOf(at: readonly Vector3[], triangles: readonly Triangle[], first: Triangle) {
  const key = (i: number) =>
    at[i]!.toArray()
      .map((v) => Math.round(v * 2000))
      .join();
  const byPlace = Map.groupBy(
    triangles.flatMap((tri) => tri.map((i) => [key(i), tri] as const)),
    ([place]) => place,
  );
  const sheet = new Set([first]);
  for (const tri of sheet) {
    for (const i of tri) for (const [, next] of byPlace.get(key(i)) ?? []) sheet.add(next);
  }
  return sheet;
}

/** Triangles of light: all three corners take one point of the atlas (`edge.cell` and the signs of tools/wardrobe). */
function linesOf(piece: Piece): Triangle[] {
  const uv = piece.geometry.getAttribute('uv');
  return trianglesOf(piece).filter(([a, b, c]) =>
    [b, c].every((i) => Math.hypot(uv.getX(i) - uv.getX(a), uv.getY(i) - uv.getY(a)) < 1e-3),
  );
}

const middleOf = (at: readonly Vector3[], tri: Triangle) =>
  tri.reduce((sum, i) => sum.add(at[i]!), new Vector3()).divideScalar(3);

/** Points spread over a triangle. */
const SAMPLES = [0, 1, 2, 3, 4].flatMap((i) =>
  Array.from(
    { length: 5 - i },
    (_, j) => [i, j, 4 - i - j].map((n) => (n + 0.2) / 4.6) as [number, number, number],
  ),
);

/** How deep (m) points of these faces lie under something else of the robe, each looked at straight from outside. */
function buried(cloth: Mesh, at: readonly Vector3[], lines: readonly Triangle[]): number[] {
  return lines.flatMap((tri) => {
    const [a, b, c] = tri.map((i) => at[i]!) as [Vector3, Vector3, Vector3];
    const out = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    // Only faces that look away from the body: not the thin walls of an edge.
    if (out.dot(middleOf(at, tri).setY(0).normalize()) < 0.6) return [];
    return SAMPLES.map(([u, v, w]) => {
      const from = new Vector3().addScaledVector(a, u).addScaledVector(b, v).addScaledVector(c, w);
      const ray = new Raycaster(from.addScaledVector(out, 0.1), out.clone().negate());
      return 0.1 - (ray.intersectObject(cloth)[0]?.distance ?? 0.1);
    });
  });
}

describe.skipIf(!hasContent)('the lines of light on the robe of the last keeper', () => {
  const { render, items } = hasContent ? shippedCatalogs() : ({} as never);

  it.each(['sturdy', 'slender'])('are whole on the %s body', async (body) => {
    const pieces = piecesOfWorn(ROBE, MAGE, render.visuals.wardrobe, items);
    const bare = { weapon: null, offhand: null };
    const look = resolveLook(render, MAGE, '#888888', { body }, bare, pieces);
    const assets = await loadCharacterAssets(look, shippedRegistry(render), render);
    const robe = assets.worn!.find(({ piece }) => piece.slot === 'chest')!.piece;
    const { object, bones } = bodyRig(assets.body).build();
    const byName = new Map(bones.map((bone) => [bone.name, bone]));
    object.updateMatrixWorld(true);
    const made = cornersOf(robe, byName);
    const mixer = new AnimationMixer(object);
    mixer.clipAction(characterClips(look, assets.body, assets.animations, render).idle!).play();
    mixer.setTime(0);
    object.updateMatrixWorld(true);
    const now = cornersOf(robe, byName);
    const shape = new BufferGeometry().setFromPoints(now);
    shape.setIndex(new BufferAttribute(robe.geometry.index!.array, 1));
    const cloth = new Mesh(shape, new MeshBasicMaterial({ side: DoubleSide }));
    const lines = linesOf(robe);
    // Down the middle of the tabard: the line, the open rhomb, the line under it.
    const sign = lines.filter((tri) => {
      const { x, y, z } = middleOf(made, tri);
      return Math.abs(x) < 0.05 && z > 0 && y > 0.3 && y < 0.95;
    });
    expect(sign.length).toBeGreaterThan(400);
    expect(Math.max(...buried(cloth, now, sign))).toBeLessThan(0.001);

    // The cape over the left arm, found by its lit hem before the shoulder: the wide sleeve stays under it.
    const lead = new Vector3(0.24, 1.26, 0.12);
    const far = (tri: Triangle) => middleOf(made, tri).distanceTo(lead);
    const hem = lines.reduce((best, tri) => (far(tri) < far(best) ? tri : best));
    const cape = [...sheetOf(made, trianglesOf(robe), hem)].filter((tri) => {
      const { x, y } = middleOf(made, tri);
      return x > 0.12 && y > 1.15;
    });
    const under = buried(cloth, now, cape);
    expect(under.length).toBeGreaterThan(500);
    expect(Math.max(...under)).toBeLessThan(0.012);
    expect(under.filter((depth) => depth > 0.003).length / under.length).toBeLessThan(0.015);
  });
});
