import {
  Bone,
  BoxGeometry,
  Color,
  Float32BufferAttribute,
  Matrix4,
  MeshLambertMaterial,
  Skeleton,
  SkinnedMesh,
  Uint8BufferAttribute,
  Vector3,
} from 'three';
import { describe, expect, it } from 'vitest';
import { Housed, readyForHouse } from './housed';
import { GLOW_APART, lanternGeometry, ROOF_LOOKS, roofGeometry } from './roofs';
import { TOWN_GLOW_ATTRIBUTE } from '../town/prop-sink';

const TINT = new Color('#d9a06a');

function crab(vertexColors = true): SkinnedMesh {
  const geometry = new BoxGeometry(1, 0.4, 1);
  const { count } = geometry.getAttribute('position');
  if (vertexColors)
    geometry.setAttribute(
      'color',
      new Float32BufferAttribute(new Float32Array(count * 3).fill(1), 3),
    );
  geometry.setAttribute('skinIndex', new Uint8BufferAttribute(new Uint8Array(count * 4), 4));
  const weights = Float32Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
  const mesh = new SkinnedMesh(geometry, new MeshLambertMaterial({ vertexColors, color: TINT }));
  const bone = new Bone();
  mesh.add(bone);
  // Models come with a scale of their own.
  mesh.bind(new Skeleton([bone]), new Matrix4().makeScale(0.25, 0.25, 0.25));
  return mesh;
}

describe('a small crab and its house as one mesh (P2)', () => {
  it('has every vertex of both, and gives the crab its own body back', () => {
    const skin = crab();
    const bare = skin.geometry;
    const housed = Housed.of(skin, 'bucket', new Bone())!;
    const both = bare.getAttribute('position').count;
    const house = roofGeometry('bucket', false);
    expect(skin.geometry.getAttribute('position').count).toBe(
      both + house.getAttribute('position').count,
    );
    expect(skin.geometry.index!.count).toBe(bare.index!.count + house.index!.count);
    housed.moveOut();
    expect(skin.geometry).toBe(bare);
  });

  it('draws the house where its bone is, in metres of the bone', () => {
    const skin = crab();
    const seat = new Bone();
    seat.position.set(3, 1, -2);
    seat.rotation.z = 0.2;
    seat.scale.setScalar(1.3);
    const at = skin.geometry.getAttribute('position').count;
    Housed.of(skin, 'bucket', seat);
    skin.position.set(3, 0, -2);
    skin.scale.setScalar(0.8);
    for (const node of [skin, seat]) node.updateMatrixWorld(true);
    skin.skeleton.update();
    const house = roofGeometry('bucket', false).getAttribute('position');
    for (const i of [0, 17, house.count - 1]) {
      const drawn = skin.getVertexPosition(at + i, new Vector3()).applyMatrix4(skin.matrixWorld);
      const meant = new Vector3().fromBufferAttribute(house, i).applyMatrix4(seat.matrixWorld);
      expect(drawn.distanceTo(meant)).toBeLessThan(1e-4);
    }
  });

  it('the colour of the mob does not reach its house', () => {
    const skin = crab();
    const at = skin.geometry.getAttribute('position').count;
    Housed.of(skin, 'keg', new Bone());
    const [drawn, meant] = [skin.geometry, roofGeometry('keg', false)].map((geometry) =>
      geometry.getAttribute('color'),
    );
    expect(drawn!.getX(at + 5) * TINT.r).toBeCloseTo(meant!.getX(5), 4);
    expect(drawn!.getZ(at + 5) * TINT.b).toBeCloseTo(meant!.getZ(5), 4);
  });

  it('a hut takes the lamp in and does not flash with its crab', () => {
    const glowOf = (isHut: boolean) => {
      const skin = crab();
      const at = skin.geometry.getAttribute('position').count;
      Housed.of(skin, 'coach_back', new Bone(), isHut);
      return Array.from(skin.geometry.getAttribute(TOWN_GLOW_ATTRIBUTE).array).slice(at);
    };
    const [small, hut] = [glowOf(false), glowOf(true)];
    expect(hut.length).toBe(
      small.length + lanternGeometry('coach_back')!.getAttribute('position').count,
    );
    expect(Math.min(...hut)).toBeGreaterThanOrEqual(GLOW_APART);
    expect(Math.max(...small)).toBeLessThan(GLOW_APART / 2);
    small.forEach((glow, i) => expect(hut[i]! - GLOW_APART).toBeCloseTo(glow, 5));
  });

  it('is built once per look, and a crab that moves in again gets no second bone', () => {
    const skin = crab();
    const seat = new Bone();
    const first = Housed.of(skin, 'bucket', seat)!;
    const { geometry, skeleton } = skin;
    first.moveOut();
    Housed.of(skin, 'bucket', seat);
    expect(skin.geometry).toBe(geometry);
    expect(skin.skeleton).toBe(skeleton);
    expect(skeleton.bones).toHaveLength(2);
  });

  it('a body without colours in its vertices keeps its house beside it', () => {
    expect(Housed.of(crab(false), 'bucket', new Bone())).toBeNull();
    const skin = crab();
    readyForHouse(skin);
    expect(skin.geometry.getAttribute(TOWN_GLOW_ATTRIBUTE).getX(3)).toBe(0);
  });

  it('every house of a small crab fits into sixteen bits with the beetle', () => {
    for (const roof of Object.keys(ROOF_LOOKS) as (keyof typeof ROOF_LOOKS)[])
      expect(roofGeometry(roof, false).getAttribute('position').count).toBeLessThan(65_535 - 4_897);
  });
});
