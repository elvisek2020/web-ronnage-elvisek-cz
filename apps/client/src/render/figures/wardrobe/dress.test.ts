/** M6.5: one geometry a person: the joined mesh must stand exactly where the single pieces would. */
import {
  type Bone,
  type BufferGeometry,
  Matrix4,
  type MeshLambertMaterial,
  Quaternion,
  Skeleton,
  SkinnedMesh,
  Vector3,
} from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { LoadedModel } from '../../assets/asset-registry';
import { OUTFIT_TINT_ATTRIBUTE } from '../outfit-tint';
import { bodyRig, restMatrix, skinnedMeshesOf } from './body-rig';
import {
  BARE_ATTRIBUTE,
  DRESS_ATTRIBUTE,
  joinDress,
  TONE_CLOTH,
  TONE_DYED,
  TONE_HEAD,
  type DressPart,
} from './dress';
import { DRESS_BIND } from './dress-space';
import { WHITE_PLACE } from './head-atlas';
import { piecesFor } from './piece-store';
import type { Piece } from './piece';
import { hasContent, shippedCatalogs, shippedRegistry } from './shipped-fixture';

const BODIES = ['sturdy', 'slender'];

/** A part of the head without a picture, as `dressed-body.ts` would hand it over. */
function headPart(mesh: SkinnedMesh): DressPart {
  const role = mesh.userData.role as string;
  const base = `#${(mesh.material as MeshLambertMaterial).color.getHexString()}`;
  return {
    geometry: mesh.geometry,
    joints: mesh.skeleton.bones.map(({ name }) => name),
    inverses: mesh.skeleton.boneInverses,
    bindMatrix: mesh.bindMatrix,
    head: { tone: { role, base }, place: WHITE_PLACE },
  };
}

/** Bends every joint a little, the same way each time. */
function pose(bones: readonly Bone[]): void {
  bones.forEach((bone, i) => {
    const axis = new Vector3(Math.sin(i), Math.cos(i * 2), Math.sin(i * 3)).normalize();
    bone.quaternion.multiply(new Quaternion().setFromAxisAngle(axis, 0.25));
  });
}

function drawn(geometry: BufferGeometry): number[] {
  return [...new Set(Array.from(geometry.index!.array))];
}

describe.skipIf(!hasContent)('joinDress', () => {
  let bodies: Map<string, LoadedModel>;
  let sets: { name: string; body: string; pieces: Piece[] }[];
  let hair: LoadedModel;

  beforeAll(async () => {
    const { render } = shippedCatalogs();
    const registry = shippedRegistry(render);
    bodies = new Map();
    sets = [];
    hair = await registry.model('asset.hair_long');
    for (const body of BODIES) {
      bodies.set(body, await registry.model(`asset.body_${body}`));
      const fit = await registry.fit!(body);
      for (const { families } of Object.values(render.visuals.wardrobe!.classes)) {
        for (const { asset } of Object.values(families)) {
          const pieces = [...piecesFor(await registry.model(asset), body, fit).values()];
          sets.push({ name: asset, body, pieces });
        }
      }
    }
  });

  const partsOf = (body: string, pieces: readonly Piece[]): DressPart[] => [
    ...pieces,
    ...[bodies.get(body)!, hair].flatMap(skinnedMeshesOf).map(headPart),
  ];

  it('moves every vertex of every family with the bones as the single pieces do', () => {
    for (const { name, body, pieces } of sets) {
      const rig = bodyRig(bodies.get(body)!);
      const parts = partsOf(body, pieces);
      const { geometry } = joinDress(parts, rig);
      const { object, bones } = rig.build();
      pose(bones);
      object.updateMatrixWorld(true);
      const byName = new Map(bones.map((bone) => [bone.name, bone]));
      const one = new SkinnedMesh(geometry);
      one.bind(new Skeleton(bones, rig.inverses), DRESS_BIND);
      one.updateMatrixWorld(true);

      const normal = geometry.getAttribute('normal');
      const [here, there, turned] = [new Vector3(), new Vector3(), new Vector3()];
      let at = 0;
      let worst = 0;
      let leaning = 1;
      for (const part of parts) {
        const single = new SkinnedMesh(part.geometry);
        single.bind(
          new Skeleton(
            part.joints.map((joint) => byName.get(joint)!),
            [...part.inverses],
          ),
          part.bindMatrix ?? new Matrix4(),
        );
        single.updateMatrixWorld(true);
        const matrix = restMatrix(part, rig);
        for (const vertex of drawn(part.geometry)) {
          single.getVertexPosition(vertex, there);
          one.getVertexPosition(at, here);
          worst = Math.max(worst, here.distanceTo(there));
          turned.fromBufferAttribute(part.geometry.getAttribute('normal'), vertex);
          turned.transformDirection(matrix);
          here.fromBufferAttribute(normal, at).normalize();
          // A few vertices of the files have no normal; they have none here either.
          if (turned.lengthSq() > 0) leaning = Math.min(leaning, here.dot(turned));
          else expect(here.lengthSq()).toBe(0);
          at += 1;
        }
      }
      // A tenth of a millimetre and one degree.
      expect(worst, `${name} ${body}`).toBeLessThan(1e-4);
      expect(leaning, `${name} ${body}`).toBeGreaterThan(Math.cos(Math.PI / 180));
      expect(at, name).toBe(geometry.getAttribute('position').count);
    }
  });

  it('costs 28 bytes a vertex, every attribute at a multiple of four, nothing undrawn', () => {
    for (const { name, body, pieces } of sets) {
      const parts = partsOf(body, pieces);
      const { geometry } = joinDress(parts, bodyRig(bodies.get(body)!));
      const { count } = geometry.getAttribute('position');
      const sizes = Object.values(geometry.attributes).map(({ array }) => array.byteLength / count);
      expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(28);
      for (const size of sizes) expect(size % 4).toBe(0);
      expect(drawn(geometry)).toHaveLength(count);
      expect(geometry.index!.array).toBeInstanceOf(Uint16Array);
      const corners = parts.reduce((sum, part) => sum + part.geometry.index!.count, 0);
      expect(geometry.index!.count, name).toBe(corners);
    }
  });

  it('writes the tone: painted cloth, dyed cloth, and one per colour of the head', () => {
    const { body, pieces } = sets.find(({ name }) => name === 'asset.wear_mage_plain')!;
    const parts = partsOf(body, pieces);
    const { geometry, tones } = joinDress(parts, bodyRig(bodies.get(body)!));
    // Hair and eyebrows are both hair, over another colour of their own.
    expect(tones.map(({ role }) => role).sort()).toEqual(['eyes', 'hair', 'hair', 'skin']);
    const paint = geometry.getAttribute(DRESS_ATTRIBUTE);
    let at = 0;
    let fingers = 0;
    for (const part of parts) {
      const dyed = part.geometry.attributes[OUTFIT_TINT_ATTRIBUTE];
      const bare = part.geometry.attributes[BARE_ATTRIBUTE];
      const own = part.head
        ? tones.findIndex(
            ({ base, role }) => base === part.head!.tone.base && role === part.head!.tone.role,
          ) + TONE_HEAD
        : TONE_CLOTH;
      for (const vertex of drawn(part.geometry)) {
        const isBare = (bare?.getX(vertex) ?? 0) > 0;
        const expected = isBare
          ? TONE_HEAD + tones.findIndex(({ role }) => role === 'skin')
          : (dyed?.getX(vertex) ?? 0) > 0
            ? TONE_DYED
            : own;
        if (isBare) fingers += 1;
        if (paint.array[at * 4 + 3] !== expected) expect.fail(`vertex ${at}`);
        at += 1;
      }
    }
    // The gloves of a new mage end at the middle joint.
    expect(fingers).toBeGreaterThan(50);
    expect(new Set(pieces.map(({ dyed }) => dyed))).toEqual(new Set([true, false]));
  });

  it('moves the UVs of the head to their place on the page, those of the clothes stay', () => {
    const { body, pieces } = sets[0]!;
    const [head] = skinnedMeshesOf(hair).map(headPart) as [DressPart];
    const place = { scale: [0.25, 0.5], offset: [0.5, 0.125] } as const;
    const parts = [pieces[0]!, { ...head, head: { ...head.head!, place } }];
    const uv = joinDress(parts, bodyRig(bodies.get(body)!)).geometry.getAttribute('uv');
    const [cloth, strand] = parts.map(({ geometry }) => geometry.getAttribute('uv'));
    const [first, second] = parts.map(({ geometry }) => drawn(geometry));
    first!.forEach((vertex, i) => {
      expect(uv.getX(i)).toBeCloseTo(cloth!.getX(vertex), 4);
      expect(uv.getY(i)).toBeCloseTo(cloth!.getY(vertex), 4);
    });
    second!.forEach((vertex, i) => {
      const at = first!.length + i;
      expect(uv.getX(at)).toBeCloseTo(strand!.getX(vertex) * 0.25 + 0.5, 4);
      expect(uv.getY(at)).toBeCloseTo(strand!.getY(vertex) * 0.5 + 0.125, 4);
    });
  });

  it('refuses a part the skeleton cannot carry', () => {
    const { pieces } = sets[0]!;
    const rig = bodyRig(bodies.get('sturdy')!);
    const piece = pieces.find(({ slot }) => slot === 'chest')!;
    const joints = piece.joints.map((name) => `${name}_x`);
    expect(() => joinDress([{ ...piece, joints }], rig)).toThrow(/no joint/);
    const inverses = piece.inverses.map((inverse, i) =>
      inverse.clone().multiply(new Matrix4().makeTranslation(i / 10, 0, 0)),
    );
    expect(() => joinDress([{ ...piece, inverses }], rig)).toThrow(/another pose/);
    // 16-bit positions cannot hold it: a vertex would come out on the other side of the figure.
    const far = piece.inverses.map((inverse) =>
      inverse.clone().multiply(new Matrix4().makeScale(30, 30, 30)),
    );
    expect(() => joinDress([{ ...piece, inverses: far }], rig)).toThrow(/too far/);
  });

  it('leaves the pieces, the body and the rig as they are', () => {
    const { body, pieces } = sets[0]!;
    const rig = bodyRig(bodies.get(body)!);
    const before = pieces.map(({ geometry }) => JSON.stringify(geometry.toJSON()));
    joinDress(partsOf(body, pieces), rig);
    expect(pieces.map(({ geometry }) => JSON.stringify(geometry.toJSON()))).toEqual(before);
    expect(bodyRig(bodies.get(body)!)).toBe(rig);
    expect(skinnedMeshesOf(bodies.get(body)!)).toHaveLength(3);
    const { object, bones } = rig.build();
    expect(bones.map(({ name }) => name)).toEqual(rig.joints);
    object.traverse((node) => expect((node as { isMesh?: boolean }).isMesh).not.toBe(true));
  });
});
