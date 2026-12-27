/** M6.5: what the hands hold: mounts per body, the atlas and its surface, pieces that hang on a cord. */
import {
  AnimationMixer,
  type Bone,
  type Mesh,
  type MeshLambertMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { LoadedModel } from '../assets/asset-registry';
import { mountFor, resolveLook } from './appearance-render';
import type { AssembledCharacter } from './assembled-character';
import { attachGear, loadGear, peekGear } from './character-gear';
import { assembleCharacter, loadCharacterAssets } from './character-figure';
import { SitPoseApplier, sitRulesOf } from './sit-pose';
import { figureRulesOf } from './figure-rules';
import {
  hasContent,
  shippedCatalogs,
  shippedRegistry,
  type ShippedRegistry,
} from './wardrobe/shipped-fixture';

describe('mountFor', () => {
  const mount = {
    socket: 'hand_l' as const,
    position: [1, 2, 3] as [number, number, number],
    rotation_deg: [10, 20, 30] as [number, number, number],
    scale: 1.1,
    hang: { yaw_deg: 50, out_deg: 4 },
    by_body: {
      slender: {
        position: [4, 5, 6] as [number, number, number],
        hang: { yaw_deg: 50, out_deg: 13 },
      },
    },
  };

  it('takes the values of the body over the common ones', () => {
    expect(mountFor(mount, 'slender')).toEqual({
      socket: 'hand_l',
      position: [4, 5, 6],
      rotation_deg: [10, 20, 30],
      scale: 1.1,
      hang: { yaw_deg: 50, out_deg: 13 },
    });
    for (const body of ['sturdy', undefined, 'constructor']) {
      expect(mountFor(mount, body)).toMatchObject({ position: [1, 2, 3], hang: { out_deg: 4 } });
    }
  });
});

describe.skipIf(!hasContent)('the shipped gear', () => {
  const { render, items } = hasContent ? shippedCatalogs() : ({} as never);
  let registry: ShippedRegistry;
  let bodies: Record<string, LoadedModel>;

  beforeAll(async () => {
    registry = shippedRegistry(render);
    bodies = {
      sturdy: await registry.model('asset.body_sturdy'),
      slender: await registry.model('asset.body_slender'),
    };
  });

  const hold = async (body: string, weapon: string | null, offhand: string | null) => {
    const look = resolveLook(render, 'class.rune_mage', '#888888', { body }, { weapon, offhand });
    const assets = await loadCharacterAssets(look, registry, render);
    return { model: assembleCharacter(look, assets, render), assets };
  };
  const heldIn = (model: AssembledCharacter, hand: string) =>
    model.object.getObjectByName(hand)!.children.find((child) => !(child as Bone).isBone);

  it('has a model, a mount and an atlas of its own for every item of both hands', async () => {
    const held = Object.values(items.items).filter(
      ({ slot }) => slot === 'right_hand' || slot === 'left_hand',
    );
    // P2, P3: eight of them are the shape of another one in another colour (`dye`).
    expect(held).toHaveLength(45 + 8);
    expect(new Set(held.map(({ visual }) => visual)).size).toBe(49);
    for (const { id, slot, visual } of held) {
      const mount = render.visuals.characters.gear[visual as 'asset.staff'];
      expect(mount?.socket, id).toBe(slot === 'right_hand' ? 'hand_r' : 'hand_l');
      const gear = await loadGear({ assetId: visual!, mount: mount! }, registry);
      expect(gear?.atlas, id).toBeDefined();
      expect(peekGear({ assetId: visual!, mount: mount! }, registry)).toEqual(gear);
    }
  });

  it('holds a weapon nearer to the wrist of the slender body', async () => {
    const at = async (body: string) =>
      heldIn((await hold(body, 'asset.weapon_guild_mace', null)).model, 'hand_r')!.position.y;
    expect(await at('sturdy')).toBeCloseTo(0.085);
    expect(await at('slender')).toBeCloseTo(0.056);
  });

  it('draws it with the atlas and the surface of armour, the file and the old models as before', async () => {
    const meshOf = (node: { traverse(callback: (node: unknown) => void): void }) => {
      const meshes: Mesh[] = [];
      node.traverse((child) => {
        if ((child as Mesh).isMesh) meshes.push(child as Mesh);
      });
      return meshes;
    };
    const { model } = await hold('sturdy', 'asset.ridge_staff', null);
    const [mesh] = meshOf(heldIn(model, 'hand_r')!);
    const material = mesh!.material as MeshLambertMaterial;
    expect(material.map).toBe(registry.peekAtlas('asset.tex_wear_staffs'));
    expect(material.customProgramCacheKey()).toMatch(/shade-fill\|armour$/);
    const template = meshOf(registry.peekModel('asset.ridge_staff')!.scene)[0]!;
    expect((template.material as MeshLambertMaterial).map).toBeNull();
    expect(template.geometry).not.toBe(mesh!.geometry);
    // sRGB bytes of the file, linear values for the renderer.
    const [file, made] = [template, mesh!].map(({ geometry }) => geometry.getAttribute('color'));
    const middle = Array.from({ length: file!.count }, (_, i) => i).find(
      (i) => file!.getX(i) > 0.3 && file!.getX(i) < 0.8,
    )!;
    expect(made!.getX(middle)).toBeCloseTo(((file!.getX(middle) + 0.055) / 1.055) ** 2.4, 3);
    const other = (await hold('sturdy', 'asset.ridge_staff', null)).model;
    expect(meshOf(heldIn(other, 'hand_r')!)[0]!.geometry).toBe(mesh!.geometry);

    const old = meshOf(heldIn((await hold('sturdy', 'asset.staff', null)).model, 'hand_r')!)[0]!;
    expect((old.material as MeshLambertMaterial).customProgramCacheKey()).not.toContain('armour');
  });

  it('leaves the hand empty when the model or its atlas cannot be loaded', async () => {
    const mount = render.visuals.characters.gear['asset.ridge_staff' as 'asset.staff']!;
    const fresh = shippedRegistry(render);
    await fresh.model('asset.ridge_staff');
    expect(peekGear({ assetId: 'asset.ridge_staff', mount }, fresh)).toBeNull();
    for (const file of ['game/wear/staffs/ridge_staff.glb', 'game/wear/staffs.webp']) {
      const broken = shippedRegistry(render, [file]);
      expect(await loadGear({ assetId: 'asset.ridge_staff', mount }, broken), file).toBeNull();
    }
  });

  it('keeps a charm upright while standing, running, casting and sitting', async () => {
    for (const body of ['sturdy', 'slender']) {
      const { model } = await hold(body, null, 'asset.willow_charm');
      const charm = heldIn(model, 'hand_l')!;
      const { out_deg: out } = mountFor(
        render.visuals.characters.gear['asset.willow_charm' as 'asset.staff']!,
        body,
      ).hang!;
      const { sitting, pose } = sitRulesOf(figureRulesOf(render), 'class.rune_mage');
      const sit = new SitPoseApplier(model.object, sitting!);
      sit.use(pose!);
      const mixer = new AnimationMixer(model.object);
      const leaning = () => {
        model.object.updateMatrixWorld(true);
        const up = new Vector3(0, 1, 0).applyQuaternion(charm.getWorldQuaternion(new Quaternion()));
        return (up.angleTo(new Vector3(0, 1, 0)) * 180) / Math.PI;
      };
      for (const [clip, seated] of [
        ['idle', 0],
        ['run', 0],
        ['attack', 0],
        ['idle', 1],
      ] as const) {
        mixer.stopAllAction();
        const action = mixer.clipAction(model.clips[clip]!).play();
        let before = 0;
        for (const share of [0.1, 0.35, 0.6, 0.85]) {
          action.time = share * model.clips[clip]!.duration;
          mixer.update(0);
          sit.apply(seated);
          before = Math.max(before, leaning());
          model.steady();
          expect(leaning(), `${body} ${clip}`).toBeCloseTo(out, 1);
          // A frame without a new pose changes nothing.
          model.steady();
          expect(leaning()).toBeCloseTo(out, 1);
        }
        // Without it the charm would stick out with the arm.
        if (clip === 'attack') expect(before).toBeGreaterThan(30);
      }
    }
  });

  it('ignores a socket the skeleton does not have', () => {
    const { scene } = bodies.sturdy!;
    expect(() => attachGear(scene, new Map(), [])).not.toThrow();
  });
});
