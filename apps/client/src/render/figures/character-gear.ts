/**
 * What a character holds: weapon, shield, staff or focus on the socket bones, placed by the mounts of
 * `content/visuals/characters.yaml`. M6.5: a mount may name an atlas, differ per body and hang the piece on a cord.
 */
import type { GearMount } from '@ronnage/content-schema';
import {
  type Bone,
  Color,
  MathUtils,
  Mesh,
  type Object3D,
  Quaternion,
  type Texture,
  Vector3,
} from 'three';
import { cloneModel, type AssetRegistry, type LoadedModel } from '../assets/asset-registry';
import type { GearPiece } from './appearance-render';
import { mergedGear } from './gear-merge';
import { patchArmour } from './wardrobe/armour-material';
import { texturedGear } from './wardrobe/gear-skin';

export interface LoadedGear {
  readonly piece: GearPiece;
  readonly model: LoadedModel;
  /** M6.5: the atlas its mount names. */
  readonly atlas?: Texture;
}

/** A piece whose model or atlas cannot be loaded is left out (null): the hand stays empty. */
export async function loadGear(
  piece: GearPiece,
  registry: AssetRegistry,
): Promise<LoadedGear | null> {
  const { texture } = piece.mount;
  try {
    const [model, atlas] = await Promise.all([
      registry.model(piece.assetId),
      texture === undefined ? undefined : registry.atlas(texture),
    ]);
    return { piece, model, ...(atlas ? { atlas } : {}) };
  } catch {
    return null;
  }
}

/** The same when everything is loaded already, else null. */
export function peekGear(piece: GearPiece, registry: AssetRegistry): LoadedGear | null {
  const { texture } = piece.mount;
  const model = registry.peekModel(piece.assetId);
  const atlas = texture === undefined ? undefined : registry.peekAtlas(texture);
  if (!model || atlas === null) return null;
  return { piece, model, ...(atlas ? { atlas } : {}) };
}

const UP = new Vector3(0, 1, 0);
const AHEAD = new Vector3(0, 0, 1);

/**
 * Keeps the pieces on a cord upright: call `steady` after everything that moves the bones. It writes the whole
 * rotation, so a frame without a new pose changes nothing.
 */
export class HangingGear {
  private readonly pieces: { readonly node: Object3D; readonly turn: Quaternion }[] = [];
  private readonly chain = new Quaternion();

  constructor(private readonly figure: Object3D) {}

  add(node: Object3D, hang: NonNullable<GearMount['hang']>): void {
    const turn = new Quaternion().setFromAxisAngle(AHEAD, MathUtils.degToRad(hang.out_deg));
    turn.multiply(new Quaternion().setFromAxisAngle(UP, MathUtils.degToRad(hang.yaw_deg)));
    this.pieces.push({ node, turn });
    this.steady();
  }

  steady(): void {
    for (const { node, turn } of this.pieces) {
      // Rotation of the hand against the figure.
      this.chain.identity();
      for (let up = node.parent; up && up !== this.figure; up = up.parent) {
        this.chain.premultiply(up.quaternion);
      }
      node.quaternion.copy(this.chain.invert()).multiply(turn);
    }
  }
}

/** P2: `item.dye` over the painted colour; the materials are the clone's own. */
function dyeMaterials(mesh: Mesh, dye: string): void {
  for (const material of [mesh.material].flat()) {
    if (!('color' in material) || !(material.color instanceof Color)) continue;
    material.color.set(dye);
    // What the figure goes back to after a flash.
    material.userData.baseColor = dye;
  }
}

/** Hangs the gear on the bones; returns what has to be kept upright. */
export function attachGear(
  figure: Object3D,
  bones: ReadonlyMap<string, Bone>,
  gear: readonly LoadedGear[],
): HangingGear {
  const hanging = new HangingGear(figure);
  for (const { piece, model, atlas } of gear) {
    const { mount } = piece;
    const socket = bones.get(mount.socket);
    if (!socket) continue;
    const node = cloneModel(atlas ? texturedGear(model, atlas) : mergedGear(model));
    node.position.set(...mount.position);
    const [x, y, z] = mount.rotation_deg.map(MathUtils.degToRad) as [number, number, number];
    node.rotation.set(x, y, z);
    node.scale.setScalar(mount.scale);
    node.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      const mesh = child as Mesh;
      mesh.userData.role = 'gear';
      if (piece.dye !== undefined) dyeMaterials(mesh, piece.dye);
    });
    // The long side of what a hand holds is its Y: a seated figure lays it across its lap (`sit-pose.ts`).
    node.userData.held = true;
    socket.add(node);
    if (mount.hang) hanging.add(node, mount.hang);
  }
  return hanging;
}

/** M6.5: gear with an atlas has the surface of armour. On top of the other patches of its material. */
export function patchSurface(mesh: Mesh): void {
  if (mesh.userData.surface !== true) return;
  for (const material of [mesh.material].flat()) patchArmour(material);
}
