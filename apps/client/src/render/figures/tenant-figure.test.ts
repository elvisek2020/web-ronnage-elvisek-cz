import {
  AnimationClip,
  Bone,
  BoxGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshLambertMaterial,
  type Object3D,
  Skeleton,
  SkinnedMesh,
  Uint8BufferAttribute,
} from 'three';
import { describe, expect, it } from 'vitest';
import type { MobRoof, MobTenant } from '@ronnage/content-schema';
import { catalogFixture } from './catalog-fixture';
import { HOUSE_LIES_S, houseSunk, risen, RISES_S, rockOf, TenantFigure } from './tenant-figure';

const TENANT = { roof: ['bucket'], defeat: 'moves_out' } as unknown as MobTenant;
const make = (scale: number) => {
  const figure = new TenantFigure('beetle', '#d9a06a', {
    ...{ catalog: null, models: false, tenant: TENANT, roof: 'bucket', scale },
  } as ConstructorParameters<typeof TenantFigure>[2]);
  const world = new Group();
  world.add(figure.root, figure.ground);
  return figure;
};
/** The same with a model of one skinned mesh that is there at once. */
const makeWithModel = (scale: number) => {
  const geometry = new BoxGeometry(1, 0.5, 1);
  const { count } = geometry.getAttribute('position');
  geometry.setAttribute('color', new Float32BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('skinIndex', new Uint8BufferAttribute(new Uint8Array(count * 4), 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(new Float32Array(count * 4), 4));
  const mesh = new SkinnedMesh(geometry, new MeshLambertMaterial({ vertexColors: true }));
  mesh.name = 'crab';
  const bone = new Bone();
  mesh.bind(new Skeleton([bone]));
  const scene = new Group();
  scene.add(bone, mesh);
  const animations = ['Idle', 'Walk'].map((name) => new AnimationClip(name, 1, []));
  const registry = { peekModel: () => ({ assetId: 'asset.creature_wolf', scene, animations }) };
  const figure = new TenantFigure('wolf', '#d9a06a', {
    ...{ registry, catalog: catalogFixture(), models: true, tenant: TENANT, roof: 'bucket', scale },
  } as unknown as ConstructorParameters<typeof TenantFigure>[2]);
  const world = new Group();
  world.add(figure.root, figure.ground);
  return { figure, world };
};
/** What a picture draws; everything on it was drawn once. */
const drawn = (world: Object3D): string[] => {
  const names: string[] = [];
  world.traverseVisible((node) => {
    if (!(node instanceof Mesh)) return;
    names.push(node.name);
    (node.onAfterRender as () => void)();
  });
  return names;
};
const casters = (root: Object3D): string[] => {
  const names: string[] = [];
  root.traverseVisible((node) => {
    if (node instanceof Mesh && node.castShadow) names.push(node.name || 'body');
  });
  return names;
};
const beaten = { x: 0, z: 0, heading: 0, from: null } as unknown as Parameters<
  TenantFigure['flee']
>[0];

describe('a creature that lives in something (P2)', () => {
  it('rises in a second and a half and stays up', () => {
    expect([risen(-1), risen(0), risen(RISES_S), risen(99)]).toEqual([0, 0, 1, 1]);
    expect(risen(RISES_S / 2)).toBeGreaterThan(0.5);
  });

  it('the house it left lies there first, then the sand takes it', () => {
    expect([houseSunk(0), houseSunk(HOUSE_LIES_S)]).toEqual([0, 0]);
    expect(houseSunk(4)).toBe(1);
  });

  it('the house does not lean while nobody walks, and never more than it may', () => {
    expect(Math.abs(rockOf(1, 0, 0.1).side)).toBe(0);
    for (let phase = 0; phase < 7; phase += 0.1)
      expect(Math.abs(rockOf(phase, 1, 0.1).side)).toBeLessThanOrEqual(0.1);
  });

  it('one shadow for a small crab and its house until it moves out, both for Pan domácí', () => {
    const small = make(1.1);
    expect(casters(small.root)).toEqual(['roof:bucket']);
    small.setDead(false, 0);
    small.flee(beaten, 1, 0);
    expect(casters(small.root)).toContain('body');
    expect(casters(small.ground)).toEqual(['roof:bucket']);
    small.setDead(false, 100);
    expect(casters(small.root)).toEqual(['roof:bucket']);
    small.setCastShadow(false);
    expect(casters(small.root)).toEqual([]);
    expect(casters(make(4).root).length).toBeGreaterThan(1);
  });

  it('Pan domácí takes his lamp along to every house, a small crab has none', () => {
    const lamps = (roof: MobRoof, scale: number) => {
      const figure = new TenantFigure('beetle', '#d9a06a', {
        ...{ catalog: null, models: false, tenant: TENANT, roof, scale },
      } as ConstructorParameters<typeof TenantFigure>[2]);
      return figure.ground.getObjectByName('tenant-pool') !== undefined;
    };
    for (const roof of ['ship_cabin', 'barrel_pile', 'boat_upturned', 'coach_back'] as const)
      expect(lamps(roof, 4), roof).toBe(true);
    expect(lamps('boat_upturned', 1.7)).toBe(false);
  });

  it('a small crab with its model is one mesh with its house, two once it moved out, and one again', () => {
    const { figure, world } = makeWithModel(1.1);
    const frame = (nowMs: number) => {
      figure.update(0.016, nowMs, 0, false, 1.1, true);
      return drawn(world);
    };
    figure.setDead(false, 0);
    // The house is drawn alone first: its program must be there when the crab moves out.
    expect(frame(0)).toEqual(['crab', 'roof:bucket']);
    expect(frame(16)).toEqual(['crab']);
    expect(casters(world)).toEqual(['crab']);
    figure.flee(beaten, 1, 20);
    expect(drawn(world)).toEqual(['crab', 'roof:bucket']);
    expect(casters(world)).toEqual(['crab', 'roof:bucket']);
    figure.setDead(false, 100);
    expect(frame(110)).toEqual(['crab']);
    figure.setModels(false);
    expect(drawn(world)).toContain('roof:bucket');
    expect(casters(world)).toEqual(['roof:bucket']);
  });

  it('Pan domácí and his house are one mesh too, with one shadow', () => {
    const { figure, world } = makeWithModel(4);
    for (const nowMs of [0, 16, 32]) figure.update(0.016, nowMs, 0, false, 4, true);
    drawn(world);
    figure.update(0.016, 48, 0, false, 4, true);
    expect(drawn(world)).toEqual(['crab']);
    expect(casters(world)).toEqual(['crab']);
  });

  it('is gone after its run, and at once for whoever finds it beaten', () => {
    const seen = make(1.1);
    seen.setDead(false, 0);
    seen.flee(beaten, 1, 0);
    expect([seen.fled(100)?.gone, seen.fled(5000)?.gone]).toEqual([false, true]);
    const found = make(1.1);
    found.flee(beaten, 1, 0);
    expect(found.fled(1)?.gone).toBe(true);
  });
});
