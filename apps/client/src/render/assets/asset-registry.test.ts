import {
  AnimationClip,
  Bone,
  BoxGeometry,
  ClampToEdgeWrapping,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Skeleton,
  SkinnedMesh,
  Texture,
  Uint16BufferAttribute,
  Float32BufferAttribute,
} from 'three';
import { describe, expect, it, vi } from 'vitest';
import { catalogFixture } from '../figures/catalog-fixture';
import {
  cloneModel,
  createAssetRegistry,
  disposeClone,
  downscaledSize,
  reliefOf,
  type AssetRegistryInternals,
  type ParsedModel,
} from './asset-registry';

/** A template with a skinned mesh (role on the parent node), a plain mesh and a clip. */
function skinnedScene(): ParsedModel {
  const scene = new Group();
  const root = new Bone();
  root.name = 'root';
  const hand = new Bone();
  hand.name = 'hand_r';
  hand.position.y = 1;
  root.add(hand);
  const geometry = new BoxGeometry(0.2, 0.2, 0.2);
  const count = geometry.getAttribute('position').count;
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(new Array(count * 4).fill(0), 4));
  geometry.setAttribute(
    'skinWeight',
    new Float32BufferAttribute(
      Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0)),
      4,
    ),
  );
  const material = new MeshStandardMaterial({ color: 0x808080, name: 'MI_Body' });
  const skinned = new SkinnedMesh(geometry, material);
  skinned.name = 'Body';
  const holder = new Group();
  holder.userData.role = 'outfit';
  holder.add(skinned);
  skinned.bind(new Skeleton([root, hand]));
  const prop = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  prop.userData.role = 'gear';
  scene.add(root, holder, prop);
  return { scene, animations: [new AnimationClip('Idle', 1, [])] };
}

function registry(overrides: Partial<AssetRegistryInternals> = {}) {
  const loadModel = vi.fn((url: string) => {
    void url;
    return Promise.resolve(skinnedScene());
  });
  const loadTexture = vi.fn((url: string) => {
    void url;
    return Promise.resolve(new Texture());
  });
  const warn = vi.fn<(message: string) => void>();
  const options: AssetRegistryInternals = {
    catalog: catalogFixture(),
    loadModel,
    loadTexture,
    warn,
    ...overrides,
  };
  return { registry: createAssetRegistry(options), loadModel, loadTexture, warn };
}

describe('createAssetRegistry', () => {
  it('loads a model once per id with the versioned URL and shares the promise', async () => {
    const { registry: assets, loadModel } = registry();
    expect(assets.peekModel('asset.body_sturdy')).toBeNull();
    const [a, b] = await Promise.all([
      assets.model('asset.body_sturdy'),
      assets.model('asset.body_sturdy'),
    ]);
    expect(a).toBe(b);
    expect(loadModel).toHaveBeenCalledTimes(1);
    expect(loadModel).toHaveBeenCalledWith('/game/characters/body_sturdy.glb?v=0123abcd');
    expect(a.assetId).toBe('asset.body_sturdy');
    expect(a.animations.map((clip) => clip.name)).toEqual(['Idle']);
    expect(assets.peekModel('asset.body_sturdy')).toBe(a);
  });

  it('converts Standard materials to Lambert and stamps inherited roles on meshes', async () => {
    const { registry: assets } = registry();
    const loaded = await assets.model('asset.body_sturdy');
    const body = loaded.scene.getObjectByName('Body') as SkinnedMesh;
    expect(body.material).toBeInstanceOf(MeshLambertMaterial);
    const material = body.material as MeshLambertMaterial;
    expect(material.color.getHexString()).toBe('808080');
    expect(material.name).toBe('MI_Body');
    expect(body.userData.role).toBe('outfit');
    // Non-PBR materials stay as they are.
    const prop = loaded.scene.children.find((child) => child.userData.role === 'gear') as Mesh;
    expect(prop.material).toBeInstanceOf(MeshBasicMaterial);
  });

  it('caches failures, warns once and never retries', async () => {
    const loadModel = vi.fn(() => Promise.reject(new Error('404')));
    const { registry: assets, warn } = registry({ loadModel });
    await expect(assets.model('asset.hair_long')).rejects.toThrow('404');
    await expect(assets.model('asset.hair_long')).rejects.toThrow('404');
    expect(loadModel).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(/^\[assets\] asset\.hair_long/);
    expect(assets.peekModel('asset.hair_long')).toBeNull();
  });

  it('rejects unknown ids, wrong kinds and a missing catalog without loading', async () => {
    const { registry: assets, loadModel, loadTexture } = registry();
    await expect(assets.model('asset.nope')).rejects.toThrow();
    await expect(assets.model('asset.tex_grass_a')).rejects.toThrow(/kind/);
    await expect(assets.texture('asset.body_sturdy')).rejects.toThrow(/kind/);
    expect(loadModel).not.toHaveBeenCalled();
    expect(loadTexture).not.toHaveBeenCalled();
    const empty = registry({ catalog: null });
    await expect(empty.registry.model('asset.body_sturdy')).rejects.toThrow();
    empty.registry.prefetch('lobby');
    expect(empty.loadModel).not.toHaveBeenCalled();
  });

  it('prepares texture assets as repeating sRGB textures with mipmaps', async () => {
    const { registry: assets, loadTexture } = registry();
    const texture = await assets.texture('asset.tex_grass_a');
    expect(loadTexture).toHaveBeenCalledWith('/game/textures/grass_a.webp?v=89abcdef');
    expect(texture.colorSpace).toBe(SRGBColorSpace);
    expect(texture.wrapS).toBe(RepeatWrapping);
    expect(texture.wrapT).toBe(RepeatWrapping);
    expect(texture.generateMipmaps).toBe(true);
    expect(await assets.texture('asset.tex_grass_a')).toBe(texture);
  });

  it('M6.5: prepares an atlas for glTF UVs, larger than other textures, and shares it', async () => {
    const image = { width: 2048, height: 2048 };
    vi.stubGlobal('document', {
      createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: () => {} }) }),
    });
    try {
      const atlasAt = async (maxTexturePx: number) => {
        const { registry: assets } = registry({
          maxTexturePxRef: () => maxTexturePx,
          loadTexture: () => {
            const texture = new Texture();
            texture.image = image;
            return Promise.resolve(texture);
          },
        });
        expect(assets.peekAtlas('asset.tex_grass_a')).toBeNull();
        const atlas = await assets.atlas('asset.tex_grass_a');
        expect(await assets.atlas('asset.tex_grass_a')).toBe(atlas);
        expect(assets.peekAtlas('asset.tex_grass_a')).toBe(atlas);
        return { assets, atlas };
      };
      // `high`: 1024 px for others, the whole atlas; `medium`: 512 px for others, half the atlas.
      const { atlas: high } = await atlasAt(1024);
      expect(high.image).toBe(image);
      const { assets, atlas: medium } = await atlasAt(512);
      expect(medium.image).toMatchObject({ width: 1024, height: 1024 });
      expect(medium).toMatchObject({
        flipY: false,
        wrapS: ClampToEdgeWrapping,
        wrapT: ClampToEdgeWrapping,
        generateMipmaps: true,
        colorSpace: SRGBColorSpace,
      });
      const disposed = vi.fn();
      medium.addEventListener('dispose', disposed);
      assets.dispose();
      expect(disposed).toHaveBeenCalledTimes(1);
      expect(assets.peekAtlas('asset.tex_grass_a')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('gives a model the pictures of the paint it names, and leaves it plain when they do not come', async () => {
    const [map, normalMap] = [new Texture(), new Texture()];
    const painted = (material: MeshStandardMaterial): ParsedModel => ({
      scene: new Group().add(new Mesh(new BoxGeometry(), material)),
      animations: [],
    });
    const hair = new MeshStandardMaterial();
    hair.userData.paint = 'asset.hair_short_sturdy';
    const surface = async (broken: boolean) => {
      const { registry: assets } = registry({
        loadModel: (url) => {
          if (url.includes('hair_long')) return Promise.resolve(painted(hair.clone()));
          if (broken) return Promise.reject(new Error('gone'));
          return Promise.resolve(painted(new MeshStandardMaterial({ map, normalMap })));
        },
      });
      const { scene } = await assets.model('asset.hair_long');
      return (scene.children[0] as Mesh).material as MeshLambertMaterial;
    };
    const lent = await surface(false);
    expect(lent.map).toBe(map);
    expect(reliefOf(lent)).toBe(normalMap);
    expect((await surface(true)).map).toBeNull();
  });

  it('prefetches every model, animation set and texture of a group', async () => {
    const { registry: assets, loadModel, loadTexture } = registry();
    assets.prefetch('lazy');
    assets.prefetch('world');
    await Promise.resolve();
    expect(loadModel).toHaveBeenCalledTimes(1);
    expect(loadModel).toHaveBeenCalledWith('/game/creatures/wolf.glb?v=0123abcd');
    expect(loadTexture).toHaveBeenCalledTimes(1);
    assets.prefetch('lobby');
    // 13 lobby models + 2 animation sets.
    expect(loadModel).toHaveBeenCalledTimes(16);
  });

  it('swallows prefetch failures (cached, warned once)', async () => {
    const loadModel = vi.fn(() => Promise.reject(new Error('offline')));
    const { registry: assets, warn } = registry({ loadModel });
    assets.prefetch('lazy');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(warn).toHaveBeenCalledTimes(1);
    await expect(assets.model('asset.creature_wolf')).rejects.toThrow('offline');
    expect(loadModel).toHaveBeenCalledTimes(1);
  });

  it('disposes cached resources and forgets them', async () => {
    const { registry: assets, loadModel } = registry();
    const loaded = await assets.model('asset.body_sturdy');
    const body = loaded.scene.getObjectByName('Body') as SkinnedMesh;
    const disposed = vi.fn();
    body.geometry.addEventListener('dispose', disposed);
    (body.material as MeshLambertMaterial).addEventListener('dispose', disposed);
    assets.dispose();
    expect(disposed).toHaveBeenCalledTimes(2);
    expect(assets.peekModel('asset.body_sturdy')).toBeNull();
    await assets.model('asset.body_sturdy');
    expect(loadModel).toHaveBeenCalledTimes(2);
  });
});

describe('cloneModel', () => {
  it('re-binds skinned meshes to cloned bones and clones materials per clone', async () => {
    const { registry: assets } = registry();
    const loaded = await assets.model('asset.body_sturdy');
    const a = cloneModel(loaded);
    const b = cloneModel(loaded);
    const meshA = a.getObjectByName('Body') as SkinnedMesh;
    const meshB = b.getObjectByName('Body') as SkinnedMesh;
    const template = loaded.scene.getObjectByName('Body') as SkinnedMesh;
    expect(meshA.geometry).toBe(template.geometry);
    expect(meshA.material).not.toBe(template.material);
    expect(meshA.material).not.toBe(meshB.material);
    expect(meshA.skeleton.bones[1]).toBe(a.getObjectByName('hand_r'));
    expect(meshA.skeleton.bones[1]).not.toBe(template.skeleton.bones[1]);
    expect(meshA.userData.role).toBe('outfit');
    expect((meshA.material as MeshLambertMaterial).userData.baseColor).toBe('#808080');

    const disposed = vi.fn();
    (meshA.material as MeshLambertMaterial).addEventListener('dispose', disposed);
    template.geometry.addEventListener('dispose', disposed);
    // The renderer gives every skeleton it draws a texture of its bones.
    meshA.skeleton.computeBoneTexture();
    meshB.skeleton.computeBoneTexture();
    meshA.skeleton.boneTexture?.addEventListener('dispose', disposed);
    disposeClone(a);
    expect(disposed).toHaveBeenCalledTimes(2);
    expect(meshA.skeleton.boneTexture).toBeNull();
    expect(meshB.skeleton.boneTexture).not.toBeNull();
  });
});

describe('downscaledSize', () => {
  it('shrinks only images larger than the limit, keeping the aspect', () => {
    expect(downscaledSize(1024, 1024, 512)).toEqual({ width: 512, height: 512 });
    expect(downscaledSize(1024, 512, 256)).toEqual({ width: 256, height: 128 });
    expect(downscaledSize(512, 512, 512)).toBeNull();
    expect(downscaledSize(0, 512, 256)).toBeNull();
    expect(downscaledSize(512, 512, Number.NaN)).toBeNull();
  });
});
