import {
  Float32BufferAttribute,
  type Material,
  Mesh,
  type MeshLambertMaterial,
  SkinnedMesh,
} from 'three';
import type { RenderCatalog } from '../assets/catalog';
import { describe, expect, it, vi } from 'vitest';
import type { AssetRegistry, LoadedModel } from '../assets/asset-registry';
import { CHARACTER_MODEL_HEIGHT } from '../character-model';
import { resolveLook } from './appearance-render';
import { catalogFixture } from './catalog-fixture';
import {
  assembleCharacter,
  CharacterFigure,
  loadCharacterAssets,
  proceduralColorsOf,
  rebindToBody,
} from './character-figure';
import { adaptClip, clipForBody, HIP_BONE } from './clips';
import { outfitTintOf, OUTFIT_TINT_ATTRIBUTE } from './outfit-tint';
import { STAND_IN_AFTER_S } from './figure-rules';
import { sitRulesOf } from './sit-pose';
import { hasContent, shippedCatalogs } from './wardrobe/shipped-fixture';
import { setWorldCover } from '../world-cover';
import { animationSet, gearModel, libraryClip, riggedModel } from './rig-fixture';

const catalog = catalogFixture();

/** Every model the fixture catalog's warden/mage looks need, synthetic. */
function models(): Map<string, LoadedModel> {
  const clips = ['Idle_Loop', 'Walk_Loop', 'Jog_Fwd_Loop', 'Hit_Chest', 'Death01'].map((name) =>
    libraryClip(name),
  );
  const entries: LoadedModel[] = [
    riggedModel('asset.body_sturdy', [
      ['Head_Mesh', 'skin'],
      ['Eyes', 'eyes'],
      ['Eyebrows', 'hair'],
    ]),
    riggedModel('asset.body_slender', [['Head_Mesh', 'skin']], 0.95),
    // Parts have a slightly different rest skeleton (outfit file).
    riggedModel(
      'asset.outfit_ranger_sturdy',
      [
        ['Ranger_Body', 'outfit'],
        ['Ranger_Arms', 'skin'],
      ],
      1.02,
    ),
    riggedModel('asset.outfit_ranger_slender', [['Ranger_Body', 'outfit']]),
    riggedModel('asset.outfit_peasant_slender', [['Peasant_Body', 'outfit']]),
    riggedModel('asset.hair_short_sturdy', [['Hair', 'hair']]),
    riggedModel('asset.hair_long', [['Hair', 'hair']]),
    riggedModel('asset.beard_full', [['Beard', 'hair']]),
    gearModel('asset.weapon_cudgel'),
    gearModel('asset.shield_round'),
    gearModel('asset.staff'),
    animationSet('asset.anim_ual1', clips),
    animationSet('asset.anim_ual2', [
      libraryClip('Sword_Regular_A', 0.8),
      libraryClip('Idle_Shield_Loop', 2),
    ]),
  ];
  return new Map(entries.map((model) => [model.assetId, model]));
}

/** A registry over synthetic models; `fail` ids reject, `deferred` keeps loads pending. */
function fakeRegistry(
  options: { fail?: string[]; sync?: boolean } = {},
): AssetRegistry & { resolveAll(): Promise<void>; calls: string[] } {
  const all = models();
  const loaded = new Map<string, LoadedModel>();
  const waiting: (() => void)[] = [];
  const calls: string[] = [];
  if (options.sync) for (const [id, model] of all) loaded.set(id, model);
  return {
    calls,
    model(assetId) {
      calls.push(assetId);
      return new Promise<LoadedModel>((resolve, reject) => {
        waiting.push(() => {
          const model = all.get(assetId);
          if (!model || options.fail?.includes(assetId)) {
            reject(new Error(`missing ${assetId}`));
            return;
          }
          loaded.set(assetId, model);
          resolve(model);
        });
      });
    },
    texture: () => Promise.reject(new Error('no textures')),
    atlas: () => Promise.reject(new Error('no textures')),
    peekAtlas: () => null,
    peekModel: (assetId) => loaded.get(assetId) ?? null,
    prefetch: () => {},
    dispose: () => {},
    async resolveAll() {
      while (waiting.length > 0) waiting.shift()?.();
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

const wardenLook = (selection: Record<string, string> = {}) =>
  resolveLook(catalog, 'class.warden', '#b5532f', selection);

function meshes(root: { traverse(cb: (node: unknown) => void): void }): Mesh[] {
  const list: Mesh[] = [];
  root.traverse((node) => {
    if (node instanceof Mesh) list.push(node as Mesh);
  });
  return list;
}

describe('adaptClip', () => {
  it('keeps rotations of known joints and the rescaled hip translation only', () => {
    const clip = libraryClip('Idle_Loop');
    const names = new Set(['root', 'pelvis', 'spine_03', 'Head', 'hand_r', 'hand_l']);
    const adapted = adaptClip(clip, names, 1.1);
    const trackNames = adapted.tracks.map((track) => track.name);
    expect(trackNames).toContain('pelvis.position');
    expect(trackNames).not.toContain('spine_03.position');
    expect(trackNames).not.toContain('Head.scale');
    expect(trackNames).not.toContain('ik_foot_l.quaternion');
    expect(trackNames.filter((name) => name.endsWith('.quaternion'))).toHaveLength(6);
    const hip = adapted.tracks.find((track) => track.name === `${HIP_BONE}.position`);
    expect(hip?.values[1]).toBeCloseTo(1.1);
    expect(hip?.values[4]).toBeCloseTo(1.21);
    // The source clip is untouched.
    expect(clip.tracks.find((t) => t.name === 'pelvis.position')?.values[1]).toBe(1);
    expect(adapted.duration).toBe(clip.duration);
  });

  it('caches per body and scales the hip by the body / mannequin ratio', () => {
    const body = riggedModel('asset.body_sturdy', [['Head_Mesh', 'skin']], 1.08);
    const set = animationSet('asset.anim_ual1', [libraryClip('Idle_Loop')]);
    const clip = set.animations[0]!;
    const a = clipForBody(body.scene, set.scene, clip);
    expect(clipForBody(body.scene, set.scene, clip)).toBe(a);
    const hip = a.tracks.find((track) => track.name === 'pelvis.position');
    // body hip 1.08 / mannequin 0.9 = 1.2
    expect(hip?.values[1]).toBeCloseTo(1.2);
  });
});

describe('assembleCharacter', () => {
  it('re-binds parts to the body skeleton, mounts gear and tints by role', async () => {
    const registry = fakeRegistry();
    const look = wardenLook({ skin: 'deep', outfit_color: 'sky', hair_color: 'black' });
    const pending = loadCharacterAssets(look, registry, catalog);
    await registry.resolveAll();
    const assets = await pending;
    const model = assembleCharacter(look, assets, catalog);

    const all = meshes(model.object);
    // Head, eyes, eyebrows + outfit body/arms + hair + beard + 2 gear = 9.
    expect(model.meshCount).toBe(all.length);
    expect(all.map((mesh) => mesh.name).sort()).toEqual(
      [
        'Beard',
        'Eyebrows',
        'Eyes',
        'Gear',
        'Gear',
        'Hair',
        'Head_Mesh',
        'Ranger_Arms',
        'Ranger_Body',
      ].sort(),
    );
    const bodyBones = new Set<unknown>();
    model.object.traverse((node) => {
      if ((node as { isBone?: boolean }).isBone) bodyBones.add(node);
    });
    for (const mesh of all) {
      if (!(mesh instanceof SkinnedMesh)) continue;
      for (const bone of mesh.skeleton.bones) expect(bodyBones.has(bone)).toBe(true);
      // Fixed culling sphere around the figure (feet at 0, centre 0.9 m up).
      expect(mesh.frustumCulled).toBe(true);
      expect(mesh.boundingSphere?.radius).toBeGreaterThan(2);
    }

    const handR = model.object.getObjectByName('hand_r');
    const cudgel = handR?.children.find((child) => child.getObjectByName('Gear'));
    expect(cudgel).toBeDefined();
    expect(cudgel?.rotation.z).toBeCloseTo(Math.PI / 2);
    expect(cudgel?.position.y).toBeCloseTo(0.05);

    const colorOf = (name: string) =>
      (
        all.find((mesh) => mesh.name === name)?.material as MeshLambertMaterial
      ).color.getHexString();
    expect(colorOf('Head_Mesh')).toBe('5a3b2c');
    expect(colorOf('Ranger_Arms')).toBe('5a3b2c');
    expect(colorOf('Ranger_Body')).toBe('a6bdd6');
    expect(colorOf('Hair')).toBe('2b2522');
    expect(colorOf('Eyebrows')).toBe('2b2522');
    expect(colorOf('Eyes')).toBe('ffffff');

    model.setTints({ skin: '#ecc7ab', hair: '#7b4b2d', outfit: '#ffffff' });
    expect(colorOf('Ranger_Body')).toBe('ffffff');
    expect(colorOf('Head_Mesh')).toBe('ecc7ab');

    // Clips: base loops, the melee attack (from the second set) adapted to the body.
    expect(Object.keys(model.clips).sort()).toEqual(
      ['attack', 'death', 'hit', 'idle', 'run', 'walk'].sort(),
    );
    expect(model.clips.attack?.name).toBe('Sword_Regular_A');
    expect(model.clips.idle?.tracks.some((t) => t.name === 'spine_03.position')).toBe(false);
  });

  it('gives every clone its own materials and disposes only them', async () => {
    const registry = fakeRegistry();
    const look = wardenLook();
    const pending = loadCharacterAssets(look, registry, catalog);
    await registry.resolveAll();
    const assets = await pending;
    const a = assembleCharacter(look, assets, catalog);
    const b = assembleCharacter(look, assets, catalog);
    const materialsA = new Set<Material>(meshes(a.object).map((m) => m.material as Material));
    for (const mesh of meshes(b.object))
      expect(materialsA.has(mesh.material as Material)).toBe(false);
    const disposed = vi.fn();
    for (const material of materialsA) material.addEventListener('dispose', disposed);
    const template = meshes(assets.body.scene)[0]!;
    template.geometry.addEventListener('dispose', disposed);
    a.dispose();
    a.dispose();
    expect(disposed).toHaveBeenCalledTimes(materialsA.size);
  });

  it('leaves out a part whose joints the body lacks', () => {
    const body = riggedModel('asset.body_sturdy', [['Head_Mesh', 'skin']]);
    const stranger = riggedModel('asset.hair_long', [['Hair', 'hair']]);
    const hair = meshes(stranger.scene)[0] as SkinnedMesh;
    hair.skeleton.bones[3]!.name = 'tail_01';
    const bones = new Map<string, never>();
    body.scene.traverse((node) => {
      if ((node as { isBone?: boolean }).isBone) bones.set(node.name, node as never);
    });
    expect(rebindToBody(hair, bones)).toBe(false);
  });
});

/** The fixture catalog with M4.3.1 additions (override clips, outfit recolouring, gear). */
function catalogV2(): RenderCatalog {
  const base = catalogFixture();
  const characters = base.visuals.characters;
  return {
    ...base,
    visuals: {
      ...base.visuals,
      characters: {
        ...characters,
        rules: { ...characters.rules, outfit_tint_strength: 0.85 },
        animation_overrides: {
          'class.warden': { idle: { asset: 'asset.anim_ual2', clip: 'Idle_Shield_Loop' } },
          'class.rune_mage': { idle: { asset: 'asset.anim_ual2', clip: 'Missing_Clip' } },
        },
        gear: {
          ...characters.gear,
          'asset.shield_round': {
            socket: 'hand_l',
            position: [0.03, -0.06, 0],
            rotation_deg: [90, -90, 0],
            scale: 1,
          },
          'asset.staff': {
            socket: 'hand_r',
            position: [-0.025, 0.085, 0.01],
            rotation_deg: [-29, 0, -170],
            scale: 1.1,
          },
        },
      },
    },
  };
}

describe('M4.3.1 character look', () => {
  it('plays the class idle override and falls back to the shared clip without it', async () => {
    const v2 = catalogV2();
    const registry = fakeRegistry();
    const warden = resolveLook(v2, 'class.warden', '#b5532f', {});
    const pending = loadCharacterAssets(warden, registry, v2);
    await registry.resolveAll();
    const model = assembleCharacter(warden, await pending, v2);
    expect(model.clips.idle?.name).toBe('Idle_Shield_Loop');
    expect(model.clips.walk?.name).toBe('Walk_Loop');

    // The mage's override names a clip the set lacks: the shared idle plays.
    const mage = resolveLook(v2, 'class.rune_mage', '#3f6fb5', {});
    const mageRegistry = fakeRegistry();
    const magePending = loadCharacterAssets(mage, mageRegistry, v2);
    await mageRegistry.resolveAll();
    expect(mageRegistry.calls).toContain('asset.anim_ual2');
    const mageModel = assembleCharacter(mage, await magePending, v2);
    expect(mageModel.clips.idle?.name).toBe('Idle_Loop');
  });

  it('still shows the model when an override asset fails to load', async () => {
    const v2 = catalogV2();
    const registry = fakeRegistry({ fail: ['asset.anim_ual2'] });
    const warden = resolveLook(v2, 'class.warden', '#b5532f', {});
    const pending = loadCharacterAssets(warden, registry, v2);
    await registry.resolveAll();
    const model = assembleCharacter(warden, await pending, v2);
    expect(model.clips.idle?.name).toBe('Idle_Loop');
  });

  it('recolours textured outfit materials in the shader, other roles keep the multiply', async () => {
    const v2 = catalogV2();
    const registry = fakeRegistry();
    const look = resolveLook(v2, 'class.warden', '#b5532f', { outfit_color: 'sky', skin: 'deep' });
    const pending = loadCharacterAssets(look, registry, v2);
    await registry.resolveAll();
    const assets = await pending;
    // Give the outfit a texture and a cloth mask on one mesh (the arms stay skin).
    const outfitTemplate = assets.parts.find((p) => p.assetId === 'asset.outfit_ranger_sturdy')!;
    for (const node of meshes(outfitTemplate.scene)) {
      (node.material as MeshLambertMaterial).map = {} as never;
      if (node.name === 'Ranger_Body') {
        const count = node.geometry.getAttribute('position').count;
        node.geometry.setAttribute(
          OUTFIT_TINT_ATTRIBUTE,
          new Float32BufferAttribute(new Array<number>(count).fill(1), 1),
        );
      }
    }
    const model = assembleCharacter(look, assets, v2);
    const material = (name: string) =>
      meshes(model.object).find((mesh) => mesh.name === name)!.material as MeshLambertMaterial;
    const cloth = outfitTintOf(material('Ranger_Body'));
    expect(cloth).not.toBeNull();
    expect(material('Ranger_Body').customProgramCacheKey()).toBe('outfit-tint-mask|shade-fill');
    expect(cloth?.uOutfitTint.value.getHexString()).toBe('a6bdd6');
    expect(cloth?.uOutfitTintStrength.value).toBe(0.85);
    // The base colour stays (the shader tints), skin roles keep the plain multiply.
    expect(material('Ranger_Body').color.getHexString()).toBe('ffffff');
    expect(outfitTintOf(material('Ranger_Arms'))).toBeNull();
    expect(material('Ranger_Arms').color.getHexString()).toBe('5a3b2c');
    expect(outfitTintOf(material('Head_Mesh'))).toBeNull();

    // `natural` = the untinted texture.
    model.setTints({ skin: '#ecc7ab', hair: '#7b4b2d', outfit: '#ffffff' });
    expect(cloth?.uOutfitTintStrength.value).toBe(0);
    expect(material('Ranger_Body').color.getHexString()).toBe('ffffff');
    // Restore the shared template for the other tests.
    for (const node of meshes(outfitTemplate.scene)) {
      (node.material as MeshLambertMaterial).map = null;
    }
  });

  it('mounts gear on the socket bone with offset, rotation and scale', async () => {
    const v2 = catalogV2();
    const registry = fakeRegistry();
    const mage = resolveLook(v2, 'class.rune_mage', '#3f6fb5', {});
    const warden = resolveLook(v2, 'class.warden', '#b5532f', {});
    const pending = Promise.all([
      loadCharacterAssets(mage, registry, v2),
      loadCharacterAssets(warden, registry, v2),
    ]);
    await registry.resolveAll();
    const [mageAssets, wardenAssets] = await pending;
    const staff = assembleCharacter(mage, mageAssets, v2)
      .object.getObjectByName('hand_r')
      ?.children.find((child) => child.getObjectByName('Gear'));
    expect(staff?.scale.x).toBeCloseTo(1.1);
    expect(staff?.rotation.x).toBeCloseTo((-29 * Math.PI) / 180);
    expect(staff?.rotation.z).toBeCloseTo((-170 * Math.PI) / 180);
    const shield = assembleCharacter(warden, wardenAssets, v2)
      .object.getObjectByName('hand_l')
      ?.children.find((child) => child.getObjectByName('Gear'));
    expect(shield?.position.toArray()).toEqual([0.03, -0.06, 0]);
    expect(shield?.rotation.y).toBeCloseTo(-Math.PI / 2);
  });
});

describe('loadCharacterAssets', () => {
  it('rejects when the body or the outfit fails, tolerates optional parts and gear', async () => {
    const failing = fakeRegistry({ fail: ['asset.outfit_ranger_sturdy'] });
    const rejected = expect(loadCharacterAssets(wardenLook(), failing, catalog)).rejects.toThrow();
    await failing.resolveAll();
    await rejected;

    const optional = fakeRegistry({ fail: ['asset.beard_full', 'asset.shield_round'] });
    const ok = loadCharacterAssets(wardenLook(), optional, catalog);
    await optional.resolveAll();
    const assets = await ok;
    expect(assets.parts.map((p) => p.assetId)).not.toContain('asset.beard_full');
    expect(assets.gear.map((g) => g.piece.assetId)).toEqual(['asset.weapon_cudgel']);
  });

  it('loads only the animation sets the look needs', async () => {
    const registry = fakeRegistry();
    const mage = resolveLook(catalog, 'class.rune_mage', '#3f6fb5', {});
    const pending = loadCharacterAssets(mage, registry, catalog);
    await registry.resolveAll();
    await pending.catch(() => {});
    expect(registry.calls).toContain('asset.anim_ual1');
    expect(registry.calls).not.toContain('asset.anim_ual2');
  });
});

describe('CharacterFigure', () => {
  it('M4.15: draws no body while the model loads, then the model in place', async () => {
    const registry = fakeRegistry();
    const onModelChange = vi.fn();
    const figure = new CharacterFigure(wardenLook(), {
      registry,
      catalog,
      models: true,
      onModelChange,
    });
    expect(figure.modelShown).toBe(false);
    // Nameplate and picking use the model's height from the start.
    expect(figure.height).toBe(1.8);
    expect(figure.bodyShown).toBe(false);
    expect(figure.root.children).toHaveLength(1);
    expect(figure.root.children[0]?.visible).toBe(false);
    await registry.resolveAll();
    expect(figure.modelShown).toBe(true);
    expect(onModelChange).toHaveBeenCalledTimes(1);
    expect(figure.height).toBe(1.8);
    const [procedural, model] = figure.root.children;
    expect(procedural?.visible).toBe(false);
    expect(model?.name).toBe('character-model:glb');
    // Frames run without errors (mixer on the synthetic rig).
    figure.attack(100);
    figure.hit(150);
    figure.update(0.016, 160, { walkedM: 0.05, moving: true, full: true });
    figure.update(0.016, 176, { walkedM: 0.05, moving: true, full: false });
    figure.dispose();
    expect(figure.root.parent).toBeNull();
  });

  it('re-tints in place when only colours change and reloads for new parts', async () => {
    const registry = fakeRegistry();
    const figure = new CharacterFigure(wardenLook(), { registry, catalog, models: true });
    await registry.resolveAll();
    const model = figure.root.children[1];
    figure.setLook(wardenLook({ outfit_color: 'sky' }));
    expect(figure.root.children[1]).toBe(model);
    figure.setLook(wardenLook({ hair: 'long' }));
    // The old model stays until the new one is ready (no flicker).
    expect(figure.root.children[1]).toBe(model);
    await registry.resolveAll();
    expect(figure.root.children[1]).not.toBe(model);
    expect(figure.modelShown).toBe(true);
  });

  it('M4.15: a late model fades in; a cached one, a covered world or no frame loop does not', async () => {
    const opacityOf = (figure: CharacterFigure): number => {
      let opacity = 1;
      figure.root.children[1]?.traverse((node) => {
        const material = (node as { material?: { opacity: number } }).material;
        if (material) opacity = Math.min(opacity, material.opacity);
      });
      return opacity;
    };
    const frame = { walkedM: 0, moving: false, full: true };
    const registry = fakeRegistry();
    const late = new CharacterFigure(wardenLook(), { registry, catalog, models: true });
    await registry.resolveAll();
    expect(opacityOf(late)).toBe(0);
    late.update(0.016, 5000, frame);
    late.update(0.016, 5125, frame);
    expect(opacityOf(late)).toBeCloseTo(0.5);
    late.update(0.016, 5250, frame);
    expect(opacityOf(late)).toBe(1);
    // A changed look replaces the shown model at once.
    late.setLook(wardenLook({ hair: 'long' }));
    await registry.resolveAll();
    expect(opacityOf(late)).toBe(1);

    const cached = fakeRegistry({ sync: true });
    expect(
      opacityOf(new CharacterFigure(wardenLook(), { registry: cached, catalog, models: true })),
    ).toBe(1);

    const still = fakeRegistry();
    const noLoop = new CharacterFigure(wardenLook(), {
      registry: still,
      catalog,
      models: true,
      fade: () => false,
    });
    await still.resolveAll();
    expect(noLoop.modelShown).toBe(true);
    expect(opacityOf(noLoop)).toBe(1);

    setWorldCover('build');
    try {
      const covered = fakeRegistry();
      const figure = new CharacterFigure(wardenLook(), {
        registry: covered,
        catalog,
        models: true,
      });
      await covered.resolveAll();
      expect(opacityOf(figure)).toBe(1);
    } finally {
      setWorldCover('none');
    }
  });

  it('M4.15: a load that never answers gets the procedural body after a while', async () => {
    const registry = fakeRegistry();
    const figure = new CharacterFigure(wardenLook(), { registry, catalog, models: true });
    const frame = { walkedM: 0, moving: false, full: true };
    figure.update(STAND_IN_AFTER_S - 1, 0, frame);
    expect(figure.bodyShown).toBe(false);
    figure.update(1, 1000, frame);
    expect(figure.root.children[0]?.visible).toBe(true);
    // The files come after all.
    await registry.resolveAll();
    expect(figure.modelShown).toBe(true);
    expect(figure.root.children[0]?.visible).toBe(false);
  });

  it('M4.15: turning models on keeps the drawn procedural body until the model is in', async () => {
    const registry = fakeRegistry();
    const figure = new CharacterFigure(wardenLook(), { registry, catalog, models: false });
    expect(figure.bodyShown).toBe(true);
    figure.setModels(true);
    expect(figure.root.children[0]?.visible).toBe(true);
    await registry.resolveAll();
    expect(figure.modelShown).toBe(true);
    expect(figure.root.children[0]?.visible).toBe(false);
  });

  it('keeps the procedural figure on load errors and without models', async () => {
    const failing = fakeRegistry({ fail: ['asset.body_sturdy'] });
    const figure = new CharacterFigure(wardenLook(), {
      registry: failing,
      catalog,
      models: true,
    });
    expect(figure.bodyShown).toBe(false);
    await failing.resolveAll();
    expect(figure.modelShown).toBe(false);
    expect(figure.bodyShown).toBe(true);
    expect(figure.root.children[0]?.visible).toBe(true);

    const registry = fakeRegistry({ sync: true });
    const low = new CharacterFigure(wardenLook(), { registry, catalog, models: false });
    expect(low.modelShown).toBe(false);
    expect(registry.calls).toEqual([]);
    // Switching models on with everything cached swaps synchronously.
    low.setModels(true);
    expect(low.modelShown).toBe(true);
    low.setModels(false);
    expect(low.modelShown).toBe(false);
    expect(low.root.children[0]?.visible).toBe(true);
  });

  it.skipIf(!hasContent)(
    'M4.8: sits down and gets up in its own time; death wins over sitting',
    async () => {
      const registry = fakeRegistry();
      const { rules } = shippedCatalogs().render.visuals.characters;
      const withSeat = {
        ...catalog,
        visuals: { ...catalog.visuals, characters: { ...catalog.visuals.characters, rules } },
      };
      const figure = new CharacterFigure(wardenLook(), {
        registry,
        catalog: withSeat,
        models: true,
      });
      await registry.resolveAll();
      const { downS, upS, dropM } = sitRulesOf(rules, 'class.warden');
      const still = { walkedM: 0, moving: false, full: false };
      figure.setSitting(true);
      figure.update(downS / 2, 100, still);
      expect(figure.seatedWeight).toBeCloseTo(0.5);
      figure.update(downS, 400, still);
      expect(figure.seatedWeight).toBe(1);
      expect(figure.height).toBeCloseTo(1.8 - dropM);
      figure.setDead(true, 500);
      figure.update(upS, 800, still);
      expect(figure.seatedWeight).toBe(0);
      expect(figure.height).toBeCloseTo(1.8);
      expect(figure.root.children[1]?.position.y).toBeCloseTo(0);
      figure.dispose();
    },
  );

  it('M4.8: the procedural figure sits on a shorter torso (low preset)', () => {
    const registry = fakeRegistry();
    const low = new CharacterFigure(wardenLook(), { registry, catalog, models: false });
    low.setSitting(true);
    low.update(5, 0, { walkedM: 0, moving: false, full: true });
    expect(low.seatedWeight).toBe(1);
    expect(low.height).toBeLessThan(CHARACTER_MODEL_HEIGHT - 0.3);
    low.setSitting(false);
    low.update(5, 16, { walkedM: 0, moving: false, full: true });
    expect(low.height).toBeCloseTo(CHARACTER_MODEL_HEIGHT);
  });

  it('keeps the procedural figure without a catalog', () => {
    const registry = fakeRegistry();
    const figure = new CharacterFigure(resolveLook(null, 'class.warden', '#b5532f', ''), {
      registry,
      catalog: null,
      models: true,
    });
    expect(figure.modelShown).toBe(false);
    expect(registry.calls).toEqual([]);
    figure.update(0.016, 0, { walkedM: 0.1, moving: true, full: true });
    figure.update(0.016, 16, { walkedM: 0, moving: false, full: true, idleTimeS: 1 });
  });
});

describe('proceduralColorsOf', () => {
  it('uses the outfit tint, skin and hair colour (no cap without hair)', () => {
    expect(proceduralColorsOf(wardenLook({ hair: 'none', skin: 'deep' }))).toEqual({
      classColor: '#b5532f',
      outfitTint: '#ffffff',
      skin: '#5a3b2c',
      hair: null,
    });
    expect(proceduralColorsOf(wardenLook()).hair).toBe('#7b4b2d');
  });
});
