/** What a character figure is made of and what comes out of it, whichever way it is put together. */
import type { TintTarget } from '@ronnage/content-schema';
import { type Group, type Material, Mesh, type Object3D } from 'three';
import type { LoadedModel } from '../assets/asset-registry';
import type { ClipSet } from './animator';
import type { LoadedGear } from './character-gear';
import type { DressedPiece } from './wardrobe/worn-parts';

/** Everything a character model needs, loaded. */
export interface CharacterAssets {
  readonly body: LoadedModel;
  readonly parts: readonly LoadedModel[];
  /** M6.5: the pieces of its clothes (`CharacterLook.worn`); hair and beard are in `parts`. */
  readonly worn?: readonly DressedPiece[];
  /** HN: `CharacterLook.headless`. */
  readonly headless?: true;
  readonly gear: readonly LoadedGear[];
  /** Animation asset id -> loaded animation set. */
  readonly animations: ReadonlyMap<string, LoadedModel>;
}

export interface AssembledCharacter {
  /** Body clone root (skeleton owner) with parts and gear attached; feet at y = 0, facing +Z. */
  readonly object: Group;
  readonly materials: readonly Material[];
  readonly clips: ClipSet;
  /** Number of meshes (draw calls without shadows). */
  readonly meshCount: number;
  /** Re-tints the materials by role. */
  setTints(tints: Readonly<Record<TintTarget, string>>): void;
  /** M6.5: turns what hangs on a cord upright; after everything that moved the bones. */
  steady(): void;
  dispose(): void;
}

export function meshesOf(root: Object3D): Mesh[] {
  const meshes: Mesh[] = [];
  root.traverse((node) => {
    if (node instanceof Mesh) meshes.push(node as Mesh);
  });
  return meshes;
}
