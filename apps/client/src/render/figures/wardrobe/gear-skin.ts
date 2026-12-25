/**
 * M6.5: weapons, shields, staffs and foci with a shared atlas. The file is one mesh with sRGB vertex colours and no
 * picture; here it gets the atlas its mount names and linear colours. Made once per model and shared like every
 * template: a figure clones it and patches its own material (`patchArmour`).
 */
import {
  BufferAttribute,
  type BufferGeometry,
  Mesh,
  MeshLambertMaterial,
  type Texture,
} from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import type { LoadedModel } from '../../assets/asset-registry';
import { ownGeometry, srgbToLinear } from './both-bodies';

const LINEAR = Array.from({ length: 256 }, (_, byte) =>
  Math.round(srgbToLinear(byte / 255) * 65535),
);

/** Files keep vertex colours as sRGB bytes (small), the renderer multiplies them as linear values. */
export function linearColors(source: BufferGeometry): BufferGeometry {
  const geometry = ownGeometry(source);
  const stored = geometry.attributes.color;
  if (!stored) return geometry;
  const colors = new Uint16Array(stored.count * 4).fill(65535);
  for (let i = 0; i < stored.count; i += 1) {
    for (let c = 0; c < 3; c += 1) {
      colors[i * 4 + c] = LINEAR[Math.round(stored.getComponent(i, c) * 255)]!;
    }
  }
  // Four values, so that every vertex starts at a multiple of four bytes; alpha 1 changes nothing.
  geometry.setAttribute('color', new BufferAttribute(colors, 4, true));
  return geometry;
}

const skinned = new WeakMap<LoadedModel, LoadedModel>();

/** The gear model drawn with `atlas`; the loaded file stays as it is. */
export function texturedGear(model: LoadedModel, atlas: Texture): LoadedModel {
  let made = skinned.get(model);
  if (!made) {
    const scene = cloneSkeleton(model.scene) as LoadedModel['scene'];
    const material = new MeshLambertMaterial({ name: 'gear', map: atlas, vertexColors: true });
    scene.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      const mesh = node as Mesh;
      mesh.geometry = linearColors(mesh.geometry);
      mesh.material = material;
      // `character-gear.ts`: this one takes the surface of the atlas.
      mesh.userData = { ...mesh.userData, role: 'gear', surface: true };
    });
    made = { ...model, scene };
    skinned.set(model, made);
  }
  return made;
}
