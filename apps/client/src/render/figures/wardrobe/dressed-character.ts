/** M6.5: a whole character in worn pieces: one mesh (`dressed-body.ts`), gear in the hands, clips. */
import { type Material, MeshLambertMaterial } from 'three';
import { disposeClone } from '../../assets/asset-registry';
import type { RenderCatalog } from '../../assets/catalog';
import type { CharacterLook } from '../appearance-render';
import { meshesOf, type AssembledCharacter, type CharacterAssets } from '../assembled-character';
import { characterClips } from '../character-clips';
import { attachGear, patchSurface } from '../character-gear';
import { CHARACTER_CULL_CENTER_Y, CHARACTER_CULL_RADIUS, setCullingSphere } from '../culling';
import { figureRulesOf } from '../figure-rules';
import { patchShadeFill } from '../shade-fill';
import { breathAt, isCalm } from './breath';
import type { DressCache } from './dress-cache';
import { buildDressedBody, type DressedParts } from './dressed-body';

export function isDressed(assets: CharacterAssets): boolean {
  return (assets.worn?.length ?? 0) > 0;
}

export function dressedParts({ body, headless, parts, worn }: CharacterAssets): DressedParts {
  return { body, parts, pieces: worn ?? [], ...(headless ? { headless } : {}) };
}

/** Builds the model of a look that wears pieces. */
export function assembleDressed(
  look: CharacterLook,
  assets: CharacterAssets,
  catalog: RenderCatalog,
  cache: DressCache,
): AssembledCharacter {
  const body = buildDressedBody(dressedParts(assets), cache);
  const { object } = body;
  object.name = 'character-model:glb';
  const hanging = attachGear(object, body.bones, assets.gear);
  const meshes = meshesOf(object);
  const materials = new Set<Material>(body.materials);
  for (const mesh of meshes) {
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    if (mesh.userData.role !== 'gear') continue;
    for (const material of [mesh.material].flat()) {
      materials.add(material);
      if (material instanceof MeshLambertMaterial) patchShadeFill(material);
    }
    patchSurface(mesh);
  }
  setCullingSphere(object, CHARACTER_CULL_CENTER_Y, CHARACTER_CULL_RADIUS);

  const strength = figureRulesOf(catalog).outfit_tint_strength ?? 0;
  body.setTints(look.tints, strength);
  const breath = look.worn?.breath ?? null;
  const calm = isCalm();
  let disposed = false;
  return {
    object,
    materials: [...materials],
    clips: characterClips(look, assets.body, assets.animations, catalog),
    meshCount: meshes.length,
    setTints: (tints) => body.setTints(tints, strength),
    steady() {
      hanging.steady();
      if (breath) body.setGlow(breathAt(breath, performance.now(), calm));
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      object.removeFromParent();
      disposeClone(object);
      body.release();
    },
  };
}
