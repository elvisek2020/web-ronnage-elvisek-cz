/** M6.5: both bodies, omitted triangles and right halves, on a small set made by hand. */
import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  MeshBasicMaterial,
  Skeleton,
  SkinnedMesh,
} from 'three';
import { describe, expect, it } from 'vitest';
import type { LoadedModel } from '../../assets/asset-registry';
import { OUTFIT_TINT_ATTRIBUTE } from '../outfit-tint';
import { bodyShape, omitRanges, rangesOf } from './both-bodies';
import { mirrored, otherSide } from './mirror';
import { piecesFor } from './piece-store';

/**
 * Three triangles: one in the middle (corners 0–2), one only the slender body shows (3–5), one on the left hand
 * (6–8). The slender body is 0.1 thinner in x; its light is one stop darker on the last triangle.
 */
function gloves(): BufferGeometry {
  const geometry = new BufferGeometry();
  const x = [0, 0.2, 0, 0, 0.2, 0, 0.6, 0.8, 0.6];
  const y = [0, 0, 0.2, 0, 0, 0.2, 0, 0, 0.2];
  const position = new BufferAttribute(new Int16Array(27), 3, true);
  const move = new BufferAttribute(new Int16Array(27), 3, true);
  x.forEach((value, i) => {
    position.setXYZ(i, value, y[i]!, 0);
    move.setXYZ(i, value > 0 ? -0.1 : 0, 0, 0);
  });
  const normal = new BufferAttribute(new Int8Array(27), 3, true);
  const color = new BufferAttribute(new Uint8Array(36), 4, true);
  for (let i = 0; i < 9; i += 1) {
    normal.setXYZ(i, 0, 0, 1);
    color.setXYZW(i, 1, 0.5, 0, (i < 6 ? 128 : 96) / 255);
  }
  geometry.setAttribute('position', position);
  geometry.setAttribute('normal', normal);
  geometry.setAttribute('color', color);
  const joints = Array.from({ length: 36 }, (_, i) => (i >= 24 && i % 4 === 0 ? 1 : 0));
  geometry.setAttribute('skinIndex', new BufferAttribute(Uint8Array.from(joints), 4));
  const weights = Array.from({ length: 36 }, (_, i) => (i % 4 === 0 ? 1 : 0));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
  geometry.setIndex([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  geometry.morphAttributes.position = [move];
  geometry.morphTargetsRelative = true;
  return geometry;
}

const JOINTS = ['spine_03', 'hand_l', 'hand_r'];

function gloveSet(): LoadedModel {
  const scene = new Group();
  const geometry = gloves();
  for (const body of ['sturdy', 'slender']) {
    const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial());
    mesh.morphTargetInfluences = [body === 'slender' ? 1 : 0];
    mesh.userData = {
      role: 'armour',
      slot: 'hands',
      body,
      mirror: [6, 3],
      dye: [6, 3],
      ...(body === 'sturdy' ? { omit: [3, 3] } : {}),
    };
    mesh.bind(
      new Skeleton(
        JOINTS.map((name) => {
          const bone = new Bone();
          bone.name = name;
          return bone;
        }),
      ),
    );
    scene.add(mesh);
  }
  return { assetId: 'asset.wear_test', scene, animations: [] };
}

const xOf = (geometry: BufferGeometry) =>
  Array.from({ length: geometry.getAttribute('position').count }, (_, i) =>
    Number(geometry.getAttribute('position').getX(i).toFixed(3)),
  );
const indexOf = (geometry: BufferGeometry) => Array.from(geometry.index!.array);

describe('bodyShape', () => {
  it('works the slender shape and its light into the vertices, the source stays', () => {
    const source = gloves();
    const slender = bodyShape(source, 1);
    expect(xOf(slender)).toEqual([0, 0.1, 0, 0, 0.1, 0, 0.5, 0.7, 0.5]);
    expect(slender.morphAttributes).toEqual({});
    const color = slender.getAttribute('color');
    expect(color.getX(0)).toBe(1);
    // One stop less light: linear 1 -> 0.5 = sRGB 0.735.
    expect(color.getX(8)).toBeCloseTo(0.735, 2);
    expect(xOf(source)[1]).toBe(0.2);
    expect(source.getAttribute('color').getX(8)).toBe(1);
    expect(xOf(bodyShape(source, 0))).toEqual(xOf(source));
  });

  it('turns the normals with the faces', () => {
    const source = gloves();
    // The hem of the first two triangles (they lie on each other) moves back: the faces lean by 45 degrees.
    const move = [0, 0, 0, 0, 0, 0, 0, 0, -0.2];
    source.morphAttributes.position = [
      new Float32BufferAttribute([...move, ...move, ...new Array<number>(9).fill(0)], 3),
    ];
    const normal = bodyShape(source, 1).getAttribute('normal');
    expect(normal.getY(0)).toBeCloseTo(Math.SQRT1_2, 1);
    expect(normal.getZ(0)).toBeCloseTo(Math.SQRT1_2, 1);
    expect(normal.getZ(8)).toBeCloseTo(1, 2);
  });
});

describe('omitRanges and mirrored', () => {
  it('leaves triangles out and moves the run to be mirrored', () => {
    const geometry = gloves();
    expect(omitRanges(geometry, rangesOf([3, 3]), [6, 3])).toEqual([3, 3]);
    expect(indexOf(geometry)).toEqual([0, 1, 2, 6, 7, 8]);
    // Part of the run itself goes.
    const cut = gloves();
    expect(omitRanges(cut, rangesOf([0, 3, 6, 3]), [3, 6])).toEqual([0, 3]);
    expect(omitRanges(cut, [], null)).toBeNull();
  });

  it('repeats a run on the other side: x, joints and winding turned', () => {
    const source = gloves();
    const both = mirrored(source, [6, 3], JOINTS);
    expect(both.getAttribute('position').count).toBe(12);
    expect(xOf(both).slice(9)).toEqual([-0.6, -0.6, -0.8]);
    expect(indexOf(both)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(both.getAttribute('skinIndex').getX(6)).toBe(1);
    expect(both.getAttribute('skinIndex').getX(9)).toBe(2);
    expect(source.getAttribute('position').count).toBe(9);
    expect(otherSide('thigh_r')).toBe('thigh_l');
    expect(otherSide('spine_03')).toBe('spine_03');
    expect(() => mirrored(source, [6, 3], ['spine_03', 'hand_l'])).toThrow(/other side of hand_l/);
  });
});

describe('piecesFor', () => {
  it('finishes the set for each body and never changes the loaded file', () => {
    const set = gloveSet();
    const before = JSON.stringify(set.scene.toJSON());
    const sturdy = piecesFor(set, 'sturdy').get('hands')!;
    const slender = piecesFor(set, 'slender').get('hands')!;
    expect(JSON.stringify(set.scene.toJSON())).toBe(before);

    expect(sturdy.geometry.index!.count).toBe(9);
    expect(slender.geometry.index!.count).toBe(12);
    expect(xOf(sturdy.geometry).slice(9)).toEqual([-0.6, -0.6, -0.8]);
    expect(xOf(slender.geometry).slice(9)).toEqual([-0.5, -0.5, -0.7]);
    // The ranges of the file count the stored index, whatever a body leaves out before them: the last
    // triangle is dyed and so is its other side.
    expect(sturdy.dyed).toBe(true);
    for (const { geometry } of [sturdy, slender]) {
      const mask = Array.from(geometry.getAttribute(OUTFIT_TINT_ATTRIBUTE).array);
      expect(mask).toEqual([0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]);
    }
    // Colours stay as painted (sRGB); the shader makes them linear.
    expect(sturdy.geometry.getAttribute('color').getY(0)).toBeCloseTo(0.5, 2);
    expect(sturdy).toMatchObject({ joints: JOINTS, hair: 'whole', beard: true, cover: null });
  });

  it('refuses a body the file does not know', () => {
    expect(() => piecesFor(gloveSet(), 'giant')).toThrow(/no pieces for the body giant/);
  });
});
