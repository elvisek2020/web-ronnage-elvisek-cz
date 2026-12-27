/**
 * P2 (docs/milestones/T2.md §7.4): a crab and its house as one mesh, so both cost one draw call and one shadow. The house hangs on a bone of its own
 * (`seat`, the last one of the skeleton), so it rocks as it did alone; its colours are in the vertices like those of the body. When the crab moves out, it gets its
 * own geometry back and the house is a mesh of its own again (`tenant-figure.ts`).
 */
import type { MobRoof } from '@ronnage/content-schema';
import {
  type Bone,
  BufferGeometry,
  type Color,
  Float32BufferAttribute,
  type MeshLambertMaterial,
  Skeleton,
  type SkinnedMesh,
  Uint16BufferAttribute,
  Uint8BufferAttribute,
} from 'three';
import { TOWN_GLOW_ATTRIBUTE } from '../town/prop-sink';
import { GLOW_APART, glowing, hutGeometry, roofGeometry } from './roofs';

/** A tint darker than this cannot be taken out of the colours of the house again. */
const LEAST_TINT = 0.02;

const built = new WeakMap<BufferGeometry, Map<string, BufferGeometry>>();

/**
 * The body and the house behind it, every vertex of the house bound to bone `seat` alone, in metres of that bone. The material multiplies all of it by the `tint`
 * of the mob, so the house has it taken out. Shared by everybody who looks the same, never disposed of.
 */
export function housedGeometry(
  body: BufferGeometry,
  roof: MobRoof,
  tint: Color,
  seat: number,
  isHut = false,
): BufferGeometry {
  const own = built.get(body) ?? new Map<string, BufferGeometry>();
  built.set(body, own);
  const key = `${roof}:${tint.getHexString()}:${seat}:${isHut}`;
  const known = own.get(key);
  if (known) return known;
  const house = isHut ? hutGeometry(roof) : roofGeometry(roof, false);
  const at = body.getAttribute('position').count;
  const count = at + house.getAttribute('position').count;
  const geometry = new BufferGeometry();
  const joined = (name: string, size: number): Float32Array => {
    const out = new Float32Array(count * size).fill(1);
    [body, house].forEach((source, part) => {
      const from = source.getAttribute(name);
      if (!from) return;
      for (let i = 0; i < from.count; i++) {
        for (let k = 0; k < Math.min(size, from.itemSize); k++)
          out[(part * at + i) * size + k] = from.getComponent(i, k);
      }
    });
    return out;
  };
  for (const name of ['position', 'normal'])
    geometry.setAttribute(name, new Float32BufferAttribute(joined(name, 3), 3));
  // As many parts as the colours of the body have: another count is another program.
  const size = body.getAttribute('color')?.itemSize ?? 3;
  const colors = joined('color', size);
  const without = [tint.r, tint.g, tint.b].map((part) => 1 / Math.max(part, LEAST_TINT));
  for (let i = at; i < count; i++) for (let k = 0; k < 3; k++) colors[i * size + k]! *= without[k]!;
  geometry.setAttribute('color', new Float32BufferAttribute(colors, size));
  const glow = new Float32Array(count);
  // A blow lights up the body; a wall as big as a hut would flash across the whole picture.
  const lit = house.getAttribute(TOWN_GLOW_ATTRIBUTE);
  for (let i = 0; i < lit.count; i++)
    glow[at + i] = Math.abs(lit.getX(i)) + (isHut ? GLOW_APART : 0);
  geometry.setAttribute(TOWN_GLOW_ATTRIBUTE, new Float32BufferAttribute(glow, 1));
  const bones = new Uint8Array(count * 4);
  const weights = new Float32Array(count * 4);
  const [skinIndex, skinWeight] = [body.getAttribute('skinIndex'), body.getAttribute('skinWeight')];
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 4; k++) {
      bones[i * 4 + k] = i < at ? skinIndex.getComponent(i, k) : k === 0 ? seat : 0;
      weights[i * 4 + k] = i < at ? skinWeight.getComponent(i, k) : k === 0 ? 1 : 0;
    }
  }
  geometry.setAttribute('skinIndex', new Uint8BufferAttribute(bones, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
  const indices = (source: BufferGeometry, first: number): number[] => {
    const length = source.index?.count ?? source.getAttribute('position').count;
    return Array.from({ length }, (_, i) => first + (source.index?.getX(i) ?? i));
  };
  geometry.setIndex(new Uint16BufferAttribute([...indices(body, 0), ...indices(house, at)], 1));
  own.set(key, geometry);
  return geometry;
}

/** Whether a body can take a house in: colours in the vertices and no picture on it. */
const fits = ({ geometry, material }: SkinnedMesh): boolean =>
  !Array.isArray(material) &&
  !(material as MeshLambertMaterial).map &&
  geometry.getAttribute('color') !== undefined;

/** Once for a fresh body: its material can show what glows in a house, so moving in and out needs no other program. */
export function readyForHouse(skin: SkinnedMesh): void {
  if (!fits(skin)) return;
  glowing(skin.material as MeshLambertMaterial, 'housed-crab');
  const { geometry } = skin;
  // Without the attribute the card takes whatever was there last.
  if (!geometry.getAttribute(TOWN_GLOW_ATTRIBUTE)) {
    const { count } = geometry.getAttribute('position');
    geometry.setAttribute(TOWN_GLOW_ATTRIBUTE, new Uint8BufferAttribute(new Uint8Array(count), 1));
  }
}

/** One body with its house on `seat`; null = this body cannot. `moveOut` gives the body its own geometry back. */
export class Housed {
  private constructor(
    readonly skin: SkinnedMesh,
    private readonly bare: BufferGeometry,
    private readonly both: BufferGeometry,
  ) {
    skin.geometry = both;
  }

  static of(skin: SkinnedMesh, roof: MobRoof, seat: Bone, isHut = false): Housed | null {
    if (!fits(skin)) return null;
    const { bindMatrix, geometry, skeleton } = skin;
    let index = skeleton.bones.indexOf(seat);
    if (index < 0) {
      index = skeleton.bones.length;
      // three puts every vertex through `bindMatrix` first; the house is in metres of its bone.
      const inverses = [...skeleton.boneInverses, bindMatrix.clone().invert()];
      skin.skeleton = new Skeleton([...skeleton.bones, seat], inverses);
      skeleton.dispose();
    }
    const { color } = skin.material as MeshLambertMaterial;
    return new Housed(skin, geometry, housedGeometry(geometry, roof, color, index, isHut));
  }

  moveOut(): void {
    if (this.skin.geometry === this.both) this.skin.geometry = this.bare;
  }
}
