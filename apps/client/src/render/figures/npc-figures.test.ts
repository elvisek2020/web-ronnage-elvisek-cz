/** M6: figures of the people of the world: look, clothes, merge, stance, head, gestures. */
import { Bone, Group, Quaternion, ShaderLib, SkinnedMesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { NPC_GARMENTS, type NpcGuideEntry } from '@ronnage/content-schema';
import type { AssetRegistry, LoadedModel } from '../assets/asset-registry';
import { catalogFixture } from './catalog-fixture';
import { assembleCharacter } from './character-figure';
import { mergeCharacter, packCells } from './character-merge';
import { BodyOutline, buildGarments } from './garments';
import { HeadLook, LOOK_CONE_RAD, lookTarget, MAX_LOOK_RAD } from './head-look';
import { PersonFigure, personAssetIds } from './npc-figure';
import { idleClipOf, LEG_TONES, resolvePersonLook, variationOf } from './npc-look';
import { personClothShader } from './person-cloth';
import { animationSet, gearModel, libraryClip, riggedModel } from './rig-fixture';
import { RelaxedStance } from './stance';

const catalog = catalogFixture();
const clips = catalog.visuals.characters.animations;
clips.npc_fold_arms = { asset: 'asset.anim_npc', clip: 'Idle_FoldArms_Loop' };
clips.npc_yes = { asset: 'asset.anim_npc', clip: 'Yes' };

type Look = NpcGuideEntry['look'];
const entry = (
  look: Partial<Look> = {},
  idle: NpcGuideEntry['idle'] = 'stand',
): Pick<NpcGuideEntry, 'id' | 'look' | 'idle'> => ({
  id: 'npc.smith',
  idle,
  look: {
    outfit: 'ranger',
    color: '#6c7889',
    legs: null,
    wear: [],
    appearance: {
      body: 'sturdy',
      skin: 'fair',
      hair: 'short',
      hair_color: 'black',
      beard: 'full',
      outfit_color: 'sky',
    },
    weapon: null,
    offhand: null,
    ...look,
  },
});

const MODELS: ReadonlyMap<string, LoadedModel> = new Map(
  [
    riggedModel('asset.body_sturdy', [
      ['Head_Mesh', 'skin'],
      ['Eyes', 'eyes'],
      ['Eyebrows', 'hair'],
    ]),
    riggedModel('asset.outfit_ranger_sturdy', [
      ['Ranger_Body', 'outfit'],
      ['Ranger_Arms', 'skin'],
    ]),
    riggedModel('asset.hair_short_sturdy', [['Hair', 'hair']]),
    riggedModel('asset.beard_full', [['Beard', 'hair']]),
    gearModel('asset.weapon_cudgel'),
    animationSet('asset.anim_ual1', [
      libraryClip('Idle_Loop'),
      libraryClip('Walk_Loop', 1.3),
      libraryClip('Jog_Fwd_Loop', 0.9),
    ]),
    animationSet('asset.anim_npc', [libraryClip('Idle_FoldArms_Loop', 2), libraryClip('Yes', 1)]),
  ].map((model) => [model.assetId, model]),
);

function registry(missing: readonly string[] = []): AssetRegistry {
  const of = (id: string) => (missing.includes(id) ? undefined : MODELS.get(id));
  return {
    model: (id) => {
      const model = of(id);
      return model ? Promise.resolve(model) : Promise.reject(new Error(id));
    },
    peekModel: (id) => of(id) ?? null,
    texture: () => Promise.reject(new Error('none')),
    atlas: () => Promise.reject(new Error('none')),
    peekAtlas: () => null,
    prefetch() {},
    dispose() {},
  };
}

const skinned = (root: Group) => {
  const meshes: SkinnedMesh[] = [];
  root.traverse((node) => {
    if (node instanceof SkinnedMesh) meshes.push(node as SkinnedMesh);
  });
  return meshes;
};

const assembled = () => {
  const look = resolvePersonLook(catalog, entry()).character;
  return assembleCharacter(
    look,
    {
      body: MODELS.get('asset.body_sturdy')!,
      parts: look.parts.map((id) => MODELS.get(id)!),
      gear: [],
      animations: new Map(),
    },
    catalog,
  );
};

describe('look of a person', () => {
  it('wears the own outfit and colours, trousers from the content or a stable earthy tone', () => {
    const look = resolvePersonLook(catalog, entry({ legs: '#112233' }));
    expect(look.character.parts[0]).toBe('asset.outfit_ranger_sturdy');
    expect(look).toMatchObject({ shirt: '#6c7889', legs: '#112233' });
    const drawn = resolvePersonLook(catalog, entry()).legs;
    expect(LEG_TONES).toContain(drawn);
    expect(resolvePersonLook(catalog, entry()).legs).toBe(drawn);
    const other = resolvePersonLook(catalog, entry({ outfit: 'peasant' }));
    expect(other.character.required).toEqual(['asset.body_sturdy', 'asset.outfit_peasant_sturdy']);
  });

  it('keeps the colours of the texture with `natural`', () => {
    const appearance = { ...entry().look.appearance, outfit_color: 'natural' };
    expect(resolvePersonLook(catalog, entry({ appearance }))).toMatchObject({
      shirt: null,
      legs: null,
    });
  });

  it('takes the light head and hair when the build ships them', () => {
    const lite = catalogFixture();
    const assets = lite.assets as Record<string, unknown>;
    assets['asset.body_sturdy_lite'] = lite.assets['asset.body_sturdy'];
    const { character } = resolvePersonLook(lite, entry());
    expect(character.body).toBe('asset.body_sturdy_lite');
    expect(character.required[0]).toBe('asset.body_sturdy_lite');
    expect(character.parts).toContain('asset.hair_short_sturdy');
  });

  it('hangs tools on the belt, stands a staff beside the free hand, gives the bun the hair colour', () => {
    const smith = resolvePersonLook(catalog, entry({ weapon: 'asset.weapon_cudgel' }, 'fold_arms'));
    expect(smith.gear[0]).toMatchObject({ assetId: 'asset.weapon_cudgel', bone: 'pelvis' });
    const keeper = resolvePersonLook(catalog, entry({ weapon: 'asset.staff' }, 'lantern'));
    expect(keeper).toMatchObject({ lantern: true });
    expect(keeper.gear[0]).toMatchObject({ bone: 'hand_l', upright: true });
    const wear = [{ piece: 'bun' as const, color: null }];
    expect(resolvePersonLook(catalog, entry({ wear })).wear).toEqual([
      { piece: 'bun', color: '#2b2522' },
    ]);
  });

  it('works without a catalog and names the loop of every idle', () => {
    expect(resolvePersonLook(null, entry()).character.body).toBeNull();
    expect((['stand', 'fold_arms', 'lantern'] as const).map(idleClipOf)).toEqual([
      null,
      'npc_fold_arms',
      'npc_lantern',
    ]);
    expect(variationOf('npc.a')).not.toBe(variationOf('npc.b'));
  });
});

describe('merge of a character', () => {
  it('packs cells without overlap', () => {
    const cells = [
      { width: 256, height: 256 },
      { width: 64, height: 32 },
      { width: 128, height: 128 },
      { width: 8, height: 8 },
    ];
    const { width, height, placed } = packCells(cells);
    placed.forEach((a, i) => {
      expect(a.x + a.width).toBeLessThanOrEqual(width);
      expect(a.y + a.height).toBeLessThanOrEqual(height);
      for (const b of placed.slice(i + 1)) {
        const apart =
          a.x + a.width <= b.x ||
          b.x + b.width <= a.x ||
          a.y + a.height <= b.y ||
          b.y + b.height <= a.y;
        expect(apart).toBe(true);
      }
    });
  });

  it('draws seven parts at once and every vertex stays where its part had it', () => {
    const { object } = assembled();
    const before = skinned(object);
    expect(before.length).toBeGreaterThan(5);
    const place = (mesh: SkinnedMesh, i: number) =>
      mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
    object.updateMatrixWorld(true);
    const wanted = before.flatMap((mesh) =>
      Array.from({ length: mesh.geometry.getAttribute('position').count }, (_, i) =>
        place(mesh, i),
      ),
    );
    const merged = mergeCharacter(object);
    object.updateMatrixWorld(true);
    // No texture in the fixture: everything fits into one mesh.
    expect(skinned(object)).toEqual([...merged.meshes]);
    expect(merged.meshes).toHaveLength(1);
    const [mesh] = merged.meshes as [SkinnedMesh];
    expect(mesh.geometry.getAttribute('position').count).toBe(wanted.length);
    wanted.forEach((at, i) => expect(place(mesh, i).distanceTo(at)).toBeLessThan(1e-4));
  });

  it('leaves out triangles hidden under a garment', () => {
    const all = mergeCharacter(assembled().object).meshes[0]!.geometry.index!.count;
    const { object } = assembled();
    const hidden = mergeCharacter(object, {
      hidden: (mesh) => mesh.userData.role === 'outfit',
    }).meshes[0]!.geometry.index!.count;
    expect(all - hidden).toBe(36);
  });

  it('patches the Lambert shader of this three.js version', () => {
    const { vertexShader, fragmentShader } = personClothShader(ShaderLib.lambert, 0.85);
    expect(vertexShader).toContain('vCloth = _tint_mask');
    expect(fragmentShader).not.toContain('#include <color_fragment>');
    expect(() => personClothShader({ vertexShader: '', fragmentShader: '' }, 1)).toThrow(/chunk/);
  });
});

describe('garments', () => {
  it('measures the outline of a body and closes its gaps', () => {
    const outline = new BodyOutline(
      [0.96, 1, 1.04].flatMap((y) => [[0, y, 0.13] as const, [0.2, y, -0.02] as const]),
    );
    expect(outline.at(1, 0)).toBeCloseTo(0.15, 1);
    // Nothing measured on the right side: the nearest direction counts.
    expect(outline.at(1, -Math.PI / 2)).toBeGreaterThan(0.1);
  });

  it('sews every piece onto the bones, with sound numbers', () => {
    const { object } = assembled();
    const wear = NPC_GARMENTS.map((piece) => ({ piece, color: '#884422' }));
    const { pieces } = buildGarments(object, wear);
    expect(pieces).toHaveLength(NPC_GARMENTS.length);
    for (const mesh of pieces) {
      const position = mesh.geometry.getAttribute('position');
      const weight = mesh.geometry.getAttribute('skinWeight');
      expect(position.array.every(Number.isFinite), mesh.name).toBe(true);
      // A zero normal is a NaN in the shader, which the bloom would spread over the picture.
      const normal = mesh.geometry.getAttribute('normal');
      for (let i = 0; i < normal.count; i += 1) {
        const length = Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i));
        expect(length, `${mesh.name} ${i}`).toBeGreaterThan(0.9);
      }
      for (let i = 0; i < position.count; i += 1) {
        const sum = [0, 1, 2, 3].reduce((total, k) => total + weight.getComponent(i, k), 0);
        expect(sum).toBeCloseTo(1, 4);
        expect(mesh.skeleton.bones[mesh.geometry.getAttribute('skinIndex').getX(i)]).toBeDefined();
      }
    }
    expect(buildGarments(assembled().object, []).pieces).toEqual([]);
  });
});

describe('pose of a person', () => {
  it('looks at whoever stands in front, never over the shoulder', () => {
    expect(lookTarget(0.3)).toBe(0.3);
    expect(lookTarget(1.5)).toBe(MAX_LOOK_RAD);
    expect(lookTarget(-1.5)).toBe(-MAX_LOOK_RAD);
    expect([null, Number.NaN, LOOK_CONE_RAD + 0.01].map(lookTarget)).toEqual([0, 0, 0]);
  });

  it('turns the head by the yaw and does not add it up over frames', () => {
    const root = new Group();
    const head = new Bone();
    head.name = 'Head';
    root.add(head);
    const look = new HeadLook(root);
    for (let i = 0; i < 200; i += 1) look.follow(0.5, 1 / 30);
    expect(look.current).toBeCloseTo(0.5, 3);
    const ahead = new Vector3(0, 0, 1).applyQuaternion(head.quaternion);
    // The head bone takes 0.6 of the turn (the neck is missing here).
    expect(Math.atan2(ahead.x, ahead.z)).toBeCloseTo(0.3, 2);
    for (let i = 0; i < 200; i += 1) look.follow(null, 1 / 30);
    expect(head.quaternion.angleTo(new Quaternion())).toBeCloseTo(0, 3);
  });

  it('straightens the legs and keeps the feet on the ground', () => {
    const root = new Group();
    const chain = ['pelvis', 'thigh_l', 'calf_l', 'foot_l', 'ball_l'].map((name, i) => {
      const bone = new Bone();
      bone.name = name;
      bone.position.y = i === 0 ? 1 : -0.3;
      return bone;
    });
    chain.reduce((parent: Group | Bone, bone) => (parent.add(bone), bone), root);
    const stance = new RelaxedStance(root);
    const [, thigh, calf] = chain as [Bone, Bone, Bone];
    const bend = (bone: Bone, angle: number) =>
      bone.quaternion.setFromAxisAngle(new Vector3(1, 0, 0), angle);
    bend(thigh, -0.8);
    bend(calf, 0.8);
    root.updateMatrixWorld(true);
    const foot = () => root.getObjectByName('ball_l')!.getWorldPosition(new Vector3()).y;
    const ground = foot();
    stance.apply(0);
    root.updateMatrixWorld(true);
    expect(foot()).toBeCloseTo(ground, 4);
    expect(root.position.y).toBeGreaterThan(0.05);
    const relaxed = thigh.quaternion.clone();
    // The clip did not move the leg this time: nothing changes.
    stance.apply(0.1);
    expect(thigh.quaternion.angleTo(relaxed)).toBeCloseTo(0, 5);
    // Whoever walks keeps the legs of the clip (M6.5).
    bend(thigh, -0.7);
    const walking = thigh.quaternion.clone();
    stance.apply(5, 0);
    expect(thigh.quaternion.angleTo(walking)).toBeCloseTo(0, 5);
    expect(root.position.y).toBeCloseTo(0, 5);
  });
});

describe('PersonFigure', () => {
  const settle = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };
  const frame = { full: true, lookYaw: null, mayBuild: true };
  const make = (idle: NpcGuideEntry['idle'], missing: string[] = [], models = true) =>
    new PersonFigure(resolvePersonLook(catalog, entry({}, idle)), {
      registry: registry(missing),
      catalog,
      models,
      variation: 0.4,
    });

  it('draws nothing while the model loads, waits for its turn and then stands there merged', async () => {
    const figure = make('fold_arms');
    expect(figure.bodyShown).toBe(false);
    expect(figure.drawCalls).toBe(0);
    await settle();
    expect(figure.buildPending).toBe(true);
    figure.update(0.1, 0, { ...frame, mayBuild: false });
    expect(figure.modelShown).toBe(false);
    figure.update(0.1, 0, frame);
    expect(figure).toMatchObject({ modelShown: true, bodyShown: true, buildPending: false });
    expect(figure.drawCalls).toBeLessThanOrEqual(4);
    // Talking falls back to the standing loop, a gesture without a clip is skipped.
    figure.setTalking(true);
    figure.gesture('yes');
    figure.gesture('interact');
    for (let i = 0; i < 40; i += 1) figure.update(0.05, i * 50, frame);
    figure.dispose();
    expect(figure.root.children).toHaveLength(0);
  });

  it('steps by the metres it walks, takes the lantern along when asked and stands again (M6.5)', async () => {
    const figure = new PersonFigure(resolvePersonLook(catalog, entry()), {
      ...{ registry: registry(), catalog, models: true, variation: 0.4, walks: true },
    });
    await settle();
    figure.update(0.1, 0, frame);
    const lantern = () => figure.root.getObjectByName('person-lantern')!;
    expect(figure.carriedLantern).toBeNull();
    expect(lantern().visible).toBe(false);
    figure.setLantern(true);
    expect(figure.carriedLantern).toBe(lantern());
    expect(lantern().visible).toBe(true);

    // The hip of the test clips rises from the first to the last moment.
    const hip = () => figure.root.getObjectByName('pelvis')!.position.y;
    const go = (walkedM: number, times: number) => {
      for (let i = 0; i < times; i += 1)
        figure.update(0.05, i * 50, { ...frame, walking: true, walkedM });
    };
    go(0, 80);
    const rest = hip();
    // Time alone moves no foot, a jump is no step.
    go(0, 7);
    go(50, 7);
    expect(hip()).toBeCloseTo(rest, 6);
    go(0.05, 5);
    const ahead = hip();
    expect(ahead).toBeGreaterThan(rest);
    go(-0.05, 3);
    expect(hip()).toBeLessThan(ahead);
    for (let i = 0; i < 40; i += 1) figure.update(0.05, i * 50, frame);
    expect(figure.modelShown).toBe(true);
    figure.dispose();
  });

  it('asks for the clips of the walk only for people who walk', () => {
    const look = resolvePersonLook(catalog, entry());
    const own = { ...catalog.visuals.characters.animations };
    own.walk = { asset: 'asset.anim_walks', clip: 'Walk' };
    const other = {
      ...catalog,
      visuals: {
        ...catalog.visuals,
        characters: { ...catalog.visuals.characters, animations: own },
      },
    };
    expect(personAssetIds(look, other)).not.toContain('asset.anim_walks');
    expect(personAssetIds(look, other, true)).toContain('asset.anim_walks');
  });

  it('lives without the optional clips and stands in procedurally without a body or on low', async () => {
    const plain = make('fold_arms', ['asset.anim_npc']);
    await settle();
    plain.update(0.1, 0, frame);
    expect(plain.modelShown).toBe(true);
    const broken = make('stand', ['asset.outfit_ranger_sturdy']);
    await settle();
    broken.update(0.1, 0, frame);
    expect(broken).toMatchObject({ modelShown: false, bodyShown: true });
    expect(make('stand', [], false).bodyShown).toBe(true);
    expect(personAssetIds(resolvePersonLook(catalog, entry()), catalog)).toContain(
      'asset.anim_ual1',
    );
  });
});
