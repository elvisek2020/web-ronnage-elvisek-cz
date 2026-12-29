/** The build on the shipped files: joints, clothes old and new, and the feet under the clips. */
import type { Matrix4, SkinnedMesh } from 'three';
import { AnimationMixer, Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { clipForBody } from '../clips';
import { bodyRig, restMatrix, skinnedMeshesOf } from '../wardrobe/body-rig';
import { piecesFor } from '../wardrobe/piece-store';
import {
  hasContent,
  shippedCatalogs,
  shippedRegistry,
  type ShippedRegistry,
} from '../wardrobe/shipped-fixture';
import { bodyParts } from './body-parts';

const BODIES = ['sturdy', 'slender'] as const;

describe.skipIf(!hasContent)('the build on the shipped bodies', () => {
  const { render } = hasContent ? shippedCatalogs() : ({} as never);
  let drawn: ShippedRegistry;
  let stored: ShippedRegistry;

  beforeAll(() => {
    drawn = shippedRegistry(render);
    const { figure: _, ...visuals } = render.visuals;
    stored = shippedRegistry({ ...render, visuals });
  });

  const jointsOf = async (registry: ShippedRegistry, id: string) => {
    const { rest } = bodyRig(await registry.model(id));
    return (name: string) => new Vector3().setFromMatrixPosition(rest.get(name)!);
  };

  it('knows the bodies and the clothes cut for them, and nothing else', () => {
    const parts = bodyParts(render);
    expect(parts.of('asset.body_sturdy')?.kind).toBe('body');
    expect(parts.of('asset.body_slender_lite')).toMatchObject({ kind: 'body', body: 'slender' });
    expect(parts.of('asset.outfit_ranger_slender')?.kind).toBe('clothes');
    for (const id of ['asset.hair_long', 'asset.anim_ual1', 'asset.wear_mage_plain', 'asset.x']) {
      expect(parts.of(id), id).toBeUndefined();
    }
    expect(bodyParts(null).filesOf('sturdy')).toEqual([]);
  });

  it.each(BODIES)('%s: longer legs under the same shoulders, arms and head', async (body) => {
    const [now, before] = await Promise.all(
      [drawn, stored].map((registry) => jointsOf(registry, `asset.body_${body}`)),
    );
    for (const joint of [
      'clavicle_l',
      'upperarm_r',
      'lowerarm_l',
      'hand_r',
      'pinky_03_l',
      'Head',
    ]) {
      expect(now!(joint).distanceTo(before!(joint)), joint).toBeLessThan(2e-3);
    }
    for (const joint of ['thigh_l', 'pelvis']) {
      expect(now!(joint).y - before!(joint).y, joint).toBeGreaterThan(0.03);
    }
    expect(now!('foot_l').y).toBeCloseTo(before!('foot_l').y, 2);
    // Hip, knee and ankle stay under each other.
    expect(now!('calf_r').x).toBeCloseTo(now!('foot_r').x, 1);
    const lite = await jointsOf(drawn, `asset.body_${body}_lite`);
    expect(lite('calf_l').distanceTo(now!('calf_l'))).toBeLessThan(1e-3);
  });

  it.each(BODIES)('%s: old clothes and new ones hang on it in one rest pose', async (body) => {
    const model = await drawn.model(`asset.body_${body}`);
    const rig = bodyRig(model);
    const fit = (await drawn.fit!(body))!;
    const old = await Promise.all(
      ['ranger', 'peasant'].map((name) => drawn.model(`asset.outfit_${name}_${body}`)),
    );
    for (const mesh of [model, ...old].flatMap(skinnedMeshesOf)) {
      const { geometry, skeleton, bindMatrix } = mesh;
      const joints = skeleton.bones.map(({ name }) => name);
      const part = { geometry, joints, inverses: skeleton.boneInverses, bindMatrix };
      expect(() => restMatrix(part, rig), mesh.name).not.toThrow();
    }
    for (const { families } of Object.values(render.visuals.wardrobe!.classes)) {
      const set = piecesFor(await drawn.model(families.plain!.asset), body, fit);
      for (const piece of set.values()) expect(() => restMatrix(piece, rig)).not.toThrow();
    }
  });

  it.each(BODIES)(
    '%s: puts an old outfit where its own joints had it, in its build',
    async (body) => {
      const id = `asset.outfit_peasant_${body}`;
      const { rest } = bodyRig(await stored.model(`asset.body_${body}`));
      const { outfits } = (await drawn.fit!(body))!;
      const pairs = [await stored.model(id), await drawn.model(id)].map(skinnedMeshesOf);
      const after = bodyRig(await drawn.model(`asset.body_${body}`));
      const at = (mesh: SkinnedMesh, joints: ReadonlyMap<string, Matrix4>, vertex: number) => {
        const [sum, point] = [new Vector3(), new Vector3()];
        const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
        let whole = 0;
        for (let k = 0; k < 4; k += 1) {
          const weight = skinWeight!.getComponent(vertex, k);
          if (weight === 0) continue;
          const joint = skinIndex!.getComponent(vertex, k);
          point.fromBufferAttribute(position!, vertex).applyMatrix4(mesh.bindMatrix);
          point.applyMatrix4(mesh.skeleton.boneInverses[joint]!);
          point.applyMatrix4(joints.get(mesh.skeleton.bones[joint]!.name)!);
          sum.addScaledVector(point, weight);
          whole += weight;
        }
        return sum.divideScalar(whole);
      };
      pairs[0]!.forEach((mesh, i) => {
        for (let vertex = 0; vertex < mesh.geometry.getAttribute('position').count; vertex += 37) {
          const wanted = outfits.move(at(mesh, rest, vertex));
          expect(at(pairs[1]![i]!, after.rest, vertex).distanceTo(wanted)).toBeLessThan(2e-4);
        }
      });
    },
  );

  it.each(BODIES)('%s: the feet stay on the ground under every clip', async (body) => {
    const model = await drawn.model(`asset.body_${body}`);
    for (const [set, name] of [
      ['asset.anim_ual1', 'Idle_Loop'],
      ['asset.anim_ual1', 'Walk_Loop'],
      ['asset.anim_ual1', 'Jog_Fwd_Loop'],
      ['asset.anim_ual2', 'Sword_Regular_A'],
    ] as const) {
      const source = await drawn.model(set);
      const clip = source.animations.find((candidate) => candidate.name === name)!;
      const { object, bones } = bodyRig(model).build();
      const feet = bones.filter((bone) => /^ball_[lr]$/.test(bone.name));
      const mixer = new AnimationMixer(object);
      mixer.clipAction(clipForBody(model.scene, source.scene, clip)).play();
      let lowest = Infinity;
      for (let i = 0; i < 40; i += 1) {
        mixer.setTime((i / 40) * clip.duration);
        object.updateMatrixWorld(true);
        for (const foot of feet) {
          lowest = Math.min(lowest, foot.getWorldPosition(new Vector3()).y);
        }
      }
      expect(lowest, name).toBeGreaterThan(-0.015);
      expect(lowest, name).toBeLessThan(0.03);
    }
  });
});
