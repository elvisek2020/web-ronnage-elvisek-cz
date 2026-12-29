/**
 * Shipped clothes in the moments of a clip, for tests that look at them as a camera does. Imported by tests only (`shipped-fixture.ts`).
 */
import {
  AnimationMixer,
  type Bone,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Skeleton,
  SkinnedMesh,
  Vector3,
} from 'three';
import { resolveLook } from '../appearance-render';
import { characterClips } from '../character-clips';
import { loadCharacterAssets } from '../character-figure';
import { bodyRig } from './body-rig';
import type { Piece } from './piece';
import { piecesOfWorn } from './pieces';
import { hasContent, shippedCatalogs, shippedRegistry } from './shipped-fixture';

/** A piece as it stands in the pose of the bones. */
export function standing(
  { geometry, joints, inverses }: Piece,
  bones: ReadonlyMap<string, Bone>,
): Mesh {
  const mesh = new SkinnedMesh(geometry);
  mesh.bind(
    new Skeleton(
      joints.map((name) => bones.get(name)!),
      [...inverses],
    ),
    new Matrix4(),
  );
  const points = Array.from({ length: geometry.getAttribute('position').count }, (_, i) =>
    mesh.getVertexPosition(i, new Vector3()),
  );
  const shape = new BufferGeometry().setFromPoints(points);
  shape.setIndex(new BufferAttribute(geometry.index!.array, 1));
  return new Mesh(shape, new MeshBasicMaterial({ side: DoubleSide }));
}

const { render, items } = hasContent ? shippedCatalogs() : ({} as never);

/** Coat and trousers on a body in moments of a clip: `see` gets both pieces and the place of a joint. */
export async function inClip(
  cls: string,
  body: string,
  [chest, legs]: readonly [string, string],
  name: 'idle' | 'attack' | 'run',
  shares: readonly number[],
  see: (skirt: Mesh, trousers: Mesh, at: (joint: string) => Vector3, share: number) => void,
): Promise<void> {
  const pieces = piecesOfWorn(`,${chest},${legs},,`, cls, render.visuals.wardrobe, items);
  const bare = { weapon: null, offhand: null };
  const look = resolveLook(render, cls, '#888888', { body }, bare, pieces);
  const assets = await loadCharacterAssets(look, registry, render);
  const [skirt, trousers] = (['chest', 'legs'] as const).map(
    (slot) => assets.worn!.find(({ piece }) => piece.slot === slot)!.piece,
  ) as [Piece, Piece];
  const { object, bones } = bodyRig(assets.body).build();
  const byName = new Map(bones.map((bone) => [bone.name, bone]));
  const at = (joint: string) => byName.get(joint)!.getWorldPosition(new Vector3());
  const mixer = new AnimationMixer(object);
  const clip = characterClips(look, assets.body, assets.animations, render)[name]!;
  mixer.clipAction(clip).play();
  for (const share of shares) {
    mixer.setTime(share * clip.duration);
    object.updateMatrixWorld(true);
    see(standing(skirt, byName), standing(trousers, byName), at, share);
  }
}
const registry = hasContent ? shippedRegistry(render) : (null as never);
