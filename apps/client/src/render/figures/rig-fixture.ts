/**
 * Synthetic rigged models for unit tests of the figure code (no files, no WebGL): a tiny skeleton
 * with the joint names of the shared humanoid rig, skinned box meshes with roles, and animation
 * clips with rotation, translation and scale tracks. Imported by tests only.
 */
import {
  AnimationClip,
  Bone,
  BoxGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshLambertMaterial,
  NumberKeyframeTrack,
  QuaternionKeyframeTrack,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  VectorKeyframeTrack,
} from 'three';
import type { LoadedModel } from '../assets/asset-registry';

export const JOINTS = ['root', 'pelvis', 'spine_03', 'Head', 'hand_r', 'hand_l'] as const;

/** A skeleton root → pelvis → spine_03 → (Head, hand_r, hand_l); `hip` = pelvis height. */
export function skeleton(hip = 1): Bone[] {
  const bones = JOINTS.map((name) => {
    const bone = new Bone();
    bone.name = name;
    return bone;
  });
  const [root, pelvis, spine, head, handR, handL] = bones as [Bone, Bone, Bone, Bone, Bone, Bone];
  pelvis.position.set(0, hip, 0);
  spine.position.set(0, 0.4, 0);
  head.position.set(0, 0.3, 0);
  handR.position.set(-0.5, 0.1, 0);
  handL.position.set(0.5, 0.1, 0);
  root.add(pelvis);
  pelvis.add(spine);
  spine.add(head, handR, handL);
  return bones;
}

function skinnedBox(name: string, role: string, color: number, bones: Bone[]): SkinnedMesh {
  const geometry = new BoxGeometry(0.3, 0.3, 0.3);
  const count = geometry.getAttribute('position').count;
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(new Array(count * 4).fill(1), 4));
  geometry.setAttribute(
    'skinWeight',
    new Float32BufferAttribute(
      Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0)),
      4,
    ),
  );
  const material = new MeshLambertMaterial({ color });
  material.userData.baseColor = `#${material.color.getHexString()}`;
  const mesh = new SkinnedMesh(geometry, material);
  mesh.name = name;
  mesh.userData.role = role;
  mesh.bind(new Skeleton(bones));
  return mesh;
}

/** A loaded model with a skeleton and skinned meshes `[name, role][]`. */
export function riggedModel(
  assetId: string,
  meshes: readonly (readonly [string, string])[],
  hip = 1,
  animations: AnimationClip[] = [],
): LoadedModel {
  const scene = new Group();
  const armature = new Group();
  armature.name = 'Armature';
  const bones = skeleton(hip);
  armature.add(bones[0] as Bone);
  scene.add(armature);
  scene.updateMatrixWorld(true);
  for (const [name, role] of meshes) armature.add(skinnedBox(name, role, 0xffffff, bones));
  scene.updateMatrixWorld(true);
  return { assetId, scene, animations };
}

/** A static gear model (one mesh, role gear). */
export function gearModel(assetId: string): LoadedModel {
  const scene = new Group();
  const mesh = new Mesh(new BoxGeometry(0.05, 0.8, 0.05), new MeshLambertMaterial());
  mesh.name = 'Gear';
  mesh.userData.role = 'gear';
  scene.add(mesh);
  return { assetId, scene, animations: [] };
}

/** A clip with rotation tracks for every joint, translation for pelvis and spine, scale, junk. */
export function libraryClip(name: string, duration = 1): AnimationClip {
  const tracks = [
    ...JOINTS.map(
      (joint) =>
        new QuaternionKeyframeTrack(`${joint}.quaternion`, [0, duration], [0, 0, 0, 1, 0, 0, 0, 1]),
    ),
    new VectorKeyframeTrack('pelvis.position', [0, duration], [0, 1, 0, 0, 1.1, 0]),
    new VectorKeyframeTrack('spine_03.position', [0, duration], [0, 0.5, 0, 0, 0.5, 0]),
    new VectorKeyframeTrack('Head.scale', [0, duration], [1, 1, 1, 1, 1, 1]),
    new QuaternionKeyframeTrack('ik_foot_l.quaternion', [0, duration], [0, 0, 0, 1, 0, 0, 0, 1]),
    new NumberKeyframeTrack('Mannequin.morphTargetInfluences[0]', [0, duration], [0, 1]),
  ];
  return new AnimationClip(name, duration, tracks);
}

/** An animation set (joints only, mannequin hip height 0.9). */
export function animationSet(assetId: string, clips: AnimationClip[]): LoadedModel {
  const scene = new Group();
  scene.add(skeleton(0.9)[0] as Bone);
  return { assetId, scene, animations: clips };
}
