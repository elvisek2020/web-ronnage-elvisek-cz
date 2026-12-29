/**
 * M6.5: the body of a figure that wears pieces: a skeleton with **one** mesh, plus one for each other class whose
 * pieces it wears (they have another atlas). All meshes share one skeleton.
 */
import {
  type Bone,
  type Group,
  type Mesh,
  type MeshLambertMaterial,
  Skeleton,
  SkinnedMesh,
} from 'three';
import { reliefOf, type LoadedModel } from '../../assets/asset-registry';
import { multiplyColors } from '../appearance-render';
import { bodyRig, restMatrix, skinnedMeshesOf } from './body-rig';
import { joinDress, type Dress, type DressPart, type HeadTone } from './dress';
import { DRESS_BIND } from './dress-space';
import type { HeadPage } from './head-atlas';
import type { DressCache, DressedShape, DressLayer } from './dress-cache';
import { kindOfRole } from './head-surface';
import { eyesAndLids } from './eyes';
import { faded } from './head-fade';
import { createPersonMaterial, type PersonMaterial } from './person-material';
import type { DressedPiece } from './worn-parts';

/** Everything of a person that ends up in the geometry. */
export interface DressedParts {
  readonly body: LoadedModel;
  /** Hair, beard and whatever else belongs to the head. */
  readonly parts: readonly LoadedModel[];
  readonly pieces: readonly DressedPiece[];
  /** HN: only the clothes; of the body there is the skeleton. */
  readonly headless?: true;
}

/** Identity of the shape; colours are not in it. How low a robe covers the legs follows from the chest. */
export function dressKey({ body, headless, parts, pieces }: DressedParts): string {
  return [
    headless ? `${body.assetId}!` : body.assetId,
    ...parts.map(({ assetId }) => assetId),
    ...pieces.map(({ piece, asset, dye = '' }) => `${piece.slot}:${asset}${dye}`),
  ].join('|');
}

/** The meshes of head, hair and beard with their places in the head atlas. */
function headParts(
  { body, headless, parts }: DressedParts,
  cache: DressCache,
): { parts: DressPart[]; heads: HeadPage } {
  const meshes = headless ? [] : [body, ...parts].flatMap(skinnedMeshesOf);
  const materials = meshes.map(
    ({ material }) => (Array.isArray(material) ? material[0] : material) as MeshLambertMaterial,
  );
  const { page, places } = cache.heads.place(
    meshes.map(({ geometry }, i) => ({
      map: materials[i]!.map,
      relief: reliefOf(materials[i]!),
      uv: geometry.attributes.uv ?? null,
    })),
  );
  return {
    heads: page,
    parts: eyesAndLids(
      meshes.map((mesh, i) =>
        faded({
          geometry: mesh.geometry,
          joints: mesh.skeleton.bones.map(({ name }) => name),
          inverses: mesh.skeleton.boneInverses,
          bindMatrix: mesh.bindMatrix,
          head: { tone: toneOf(mesh, materials[i]!), place: places[i]! },
        }),
      ),
      bodyRig(body),
      restMatrix,
    ),
  };
}

function toneOf(mesh: Mesh, material: MeshLambertMaterial): HeadTone {
  const role: unknown = mesh.userData.role;
  return {
    role: typeof role === 'string' ? role : 'plain',
    base: `#${material.color.getHexString()}`,
  };
}

function shapeOf(person: DressedParts, cache: DressCache): DressedShape {
  const rig = bodyRig(person.body);
  const head = headParts(person, cache);
  const main = mainAtlas(person.pieces);
  const atlases = [...new Set(person.pieces.map(({ atlas }) => atlas))];
  const layers = [main, ...atlases.filter((atlas) => atlas !== main)].map((atlas): DressLayer => {
    const clothes = person.pieces.filter((entry) => entry.atlas === atlas);
    const parts = [
      ...clothes.map(({ piece, dye }): DressPart => (dye ? { ...piece, dye } : piece)),
      ...(atlas === main ? head.parts : []),
    ];
    return { atlas, dress: joinDress(parts, rig) };
  });
  return { layers, heads: head.heads.texture, relief: head.heads.relief };
}

/** The atlas most of the pieces need. */
function mainAtlas(pieces: readonly DressedPiece[]): DressedPiece['atlas'] {
  const count = (atlas: DressedPiece['atlas']) =>
    pieces.filter((entry) => entry.atlas === atlas).length;
  const [first] = pieces;
  if (!first) throw new Error('nobody is drawn without clothes');
  return pieces.reduce(
    (best, { atlas }) => (count(atlas) > count(best) ? atlas : best),
    first.atlas,
  );
}

export interface DressedBody {
  readonly object: Group;
  readonly bones: ReadonlyMap<string, Bone>;
  readonly materials: readonly MeshLambertMaterial[];
  /** `tints` by role (`skin`, `hair`; `outfit` = the dye of simple clothes) and the strength of the dye. */
  setTints(tints: Readonly<Record<string, string>>, dyeStrength: number): void;
  /** R2.4: brightness of the glowing lines, 1 = as painted. */
  setGlow(light: number): void;
  /** Gives the shared geometry back; materials and the skeleton belong to the object (`disposeClone`). */
  release(): void;
}

/** Builds the skeleton and the meshes of a dressed person. */
export function buildDressedBody(person: DressedParts, cache: DressCache): DressedBody {
  const lease = cache.wear(dressKey(person), () => shapeOf(person, cache));
  const { shape } = lease;
  const rig = bodyRig(person.body);
  const { object, bones } = rig.build();
  const skeleton = new Skeleton(bones, rig.inverses);
  const looks: { dress: Dress; paint: PersonMaterial }[] = [];
  for (const { dress, atlas } of shape.layers) {
    const paint = createPersonMaterial(atlas, shape.heads, shape.relief);
    paint.setKinds(dress.tones.map(({ role }) => kindOfRole(role)));
    const mesh = new SkinnedMesh(dress.geometry, paint.material);
    mesh.name = looks.length === 0 ? 'person' : 'person_other_class';
    mesh.userData = { role: 'person' };
    mesh.bind(skeleton, DRESS_BIND);
    object.add(mesh);
    looks.push({ dress, paint });
  }
  return {
    object,
    bones: new Map(bones.map((bone) => [bone.name, bone])),
    materials: looks.map(({ paint }) => paint.material),
    setTints(tints, dyeStrength) {
      for (const { dress, paint } of looks) {
        const head = dress.tones.map(({ role, base }) => {
          const tint = Object.hasOwn(tints, role) ? tints[role] : undefined;
          return tint === undefined ? base : multiplyColors(base, tint);
        });
        paint.setColors(head, tints.outfit ?? '#ffffff', dyeStrength);
        const skin = dress.tones.findIndex(({ role }) => role === 'skin');
        if (skin !== -1) paint.setSkin(head[skin]!);
      }
    },
    setGlow(light) {
      for (const { paint } of looks) paint.setGlow(light);
    },
    release: () => lease.release(),
  };
}
