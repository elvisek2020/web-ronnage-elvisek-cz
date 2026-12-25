/**
 * Test doubles for the world renderers (not used by the app): an in-memory asset registry whose
 * models are small box meshes and whose textures are blank, plus world visuals that reference
 * them. Vitest runs in node, so nothing here touches WebGL or the network.
 */
import type { AssetLoadGroup, WorldVisuals } from '@ronnage/content-schema';
import { BoxGeometry, Group, Mesh, MeshLambertMaterial, Texture } from 'three';
import type { AssetRegistry, LoadedModel } from '../assets/asset-registry';

export interface FakeRegistry extends AssetRegistry {
  /** Asset ids requested so far (model and texture loads, in call order). */
  readonly requests: string[];
  readonly prefetched: AssetLoadGroup[];
}

/** A model of `parts` boxes stacked along +Y, each `size` (width, height, depth) metres. */
export function boxModel(
  assetId: string,
  size: [number, number, number] = [1, 2, 1],
  parts = 1,
): LoadedModel {
  const scene = new Group();
  for (let i = 0; i < parts; i++) {
    const mesh = new Mesh(new BoxGeometry(...size), new MeshLambertMaterial());
    mesh.position.y = size[1] / 2 + i * size[1];
    scene.add(mesh);
  }
  return { assetId, scene, animations: [] };
}

/**
 * Registry over a fixed set of models and textures; every other id rejects (like a 404 or a parse
 * error). Loads resolve asynchronously, like the real loader.
 */
export function fakeRegistry(
  models: Readonly<Record<string, LoadedModel>>,
  textures: readonly string[] = [],
): FakeRegistry {
  const requests: string[] = [];
  const prefetched: AssetLoadGroup[] = [];
  const textureCache = new Map(textures.map((id) => [id, new Texture()]));
  return {
    requests,
    prefetched,
    model(assetId) {
      requests.push(assetId);
      const model = models[assetId];
      return model ? Promise.resolve(model) : Promise.reject(new Error(`no ${assetId}`));
    },
    texture(assetId) {
      requests.push(assetId);
      const texture = textureCache.get(assetId);
      return texture ? Promise.resolve(texture) : Promise.reject(new Error(`no ${assetId}`));
    },
    atlas: (assetId) => Promise.reject(new Error(`no ${assetId}`)),
    peekModel: (assetId) => models[assetId] ?? null,
    peekAtlas: () => null,
    prefetch(group) {
      prefetched.push(group);
    },
    dispose() {},
  };
}

/** World visuals shaped like content/visuals/world.yaml. */
export function fakeWorldVisuals(): WorldVisuals {
  return {
    terrain: {
      tile_m: 6,
      layers: {
        grass: 'asset.tex_grass',
        forest: 'asset.tex_forest',
        dirt: 'asset.tex_dirt',
        cobble: 'asset.tex_cobble',
        water: 'asset.tex_riverbed',
        rock: 'asset.tex_rock',
        bridge: 'asset.tex_dirt',
        ford: 'asset.tex_pebbles',
      },
      outer: 'asset.tex_meadow',
    },
    water: { texture: 'asset.tex_water', flow_mps: 0.12, color: '#c0e0ee', opacity: 0.78 },
    props: {
      tree_oak: { variants: ['asset.tree_oak_1', 'asset.tree_oak_2'], fit: 'height' },
      tree_pine: { variants: ['asset.tree_pine_1'], fit: 'height' },
      bush: { variants: ['asset.bush_1', 'asset.bush_2'], fit: 'footprint' },
      rock_small: { variants: ['asset.rock_1'], fit: 'footprint' },
      rock_large: { variants: ['asset.rock_1'], fit: 'footprint' },
      house: {
        textures: {
          wall: 'asset.tex_plaster',
          timber: 'asset.tex_wood_trim',
          roof: 'asset.tex_roof_tiles',
          base: 'asset.tex_stone_trim',
        },
        decor: ['asset.house_door', 'asset.house_window', 'asset.house_chimney'],
        fit: 'height',
      },
      bridge: {
        textures: { planks: 'asset.tex_wood_trim', base: 'asset.tex_stone_trim' },
        fit: 'height',
      },
      wall: {
        variants: ['asset.castle_wall'],
        fit: 'stretch',
        segment_length_m: 0.5,
        tint: '#c9b89a',
      },
      gate: { variants: ['asset.castle_gate'], fit: 'stretch', tint: '#c9b89a' },
      fence: { variants: ['asset.fence'], fit: 'stretch' },
      stall: {
        variants: ['asset.stall', 'asset.stall_cart'],
        decor: ['asset.barrel', 'asset.crate'],
        fit: 'footprint',
      },
      ruin_tower: { variants: ['asset.ruin_tower'], fit: 'footprint' },
    },
  };
}

/** Every model id of `fakeWorldVisuals` as a box model. */
export function allWorldModels(): Record<string, LoadedModel> {
  const ids = [
    'asset.tree_oak_1',
    'asset.tree_oak_2',
    'asset.tree_pine_1',
    'asset.bush_1',
    'asset.bush_2',
    'asset.rock_1',
    'asset.house_door',
    'asset.house_window',
    'asset.house_chimney',
    'asset.castle_wall',
    'asset.castle_gate',
    'asset.fence',
    'asset.stall',
    'asset.stall_cart',
    'asset.barrel',
    'asset.crate',
    'asset.ruin_tower',
  ];
  return Object.fromEntries(ids.map((id) => [id, boxModel(id, [1, 2, 1], 2)]));
}

/** Every texture id of `fakeWorldVisuals`. */
export const ALL_WORLD_TEXTURES = [
  'asset.tex_grass',
  'asset.tex_forest',
  'asset.tex_dirt',
  'asset.tex_cobble',
  'asset.tex_riverbed',
  'asset.tex_rock',
  'asset.tex_pebbles',
  'asset.tex_meadow',
  'asset.tex_water',
  'asset.tex_plaster',
  'asset.tex_wood_trim',
  'asset.tex_roof_tiles',
  'asset.tex_stone_trim',
] as const;

/**
 * M4.3.1 world visuals shaped like the current content/visuals/world.yaml props block: textured
 * masonry walls and gate (+ portcullis, banner), the assembled well with a bucket, house lantern,
 * stall produce and tree far variants.
 */
export function fakeTownVisuals(): WorldVisuals {
  const base = fakeWorldVisuals();
  return {
    ...base,
    props: {
      ...base.props,
      tree_oak: {
        variants: ['asset.tree_oak_1', 'asset.tree_oak_2'],
        far_variants: ['asset.tree_oak_1_far', 'asset.tree_oak_2_far'],
        fit: 'height',
      },
      tree_pine: {
        variants: ['asset.tree_pine_1'],
        far_variants: ['asset.tree_pine_1_far'],
        fit: 'height',
      },
      house: {
        ...base.props.house,
        fit: 'height',
        decor: [
          'asset.house_door',
          'asset.house_window',
          'asset.house_chimney',
          'asset.lantern_wall',
        ],
      },
      wall: {
        textures: { wall: 'asset.tex_stone_wall', cap: 'asset.tex_stone_trim' },
        battlements: { merlon_m: 0.9, height_m: 0.6, gap_m: 0.7 },
        fit: 'stretch',
      },
      gate: {
        textures: {
          wall: 'asset.tex_stone_wall',
          cap: 'asset.tex_stone_trim',
          roof: 'asset.tex_roof_tiles',
        },
        battlements: { merlon_m: 0.9, height_m: 0.6, gap_m: 0.7 },
        decor: ['asset.gate_portcullis', 'asset.banner'],
        fit: 'stretch',
      },
      well: { variants: ['asset.town_well'], decor: ['asset.bucket'], fit: 'footprint' },
      stall: {
        variants: ['asset.stall', 'asset.stall_cart'],
        decor: ['asset.barrel', 'asset.crate', 'asset.barrel_apples', 'asset.crate_produce'],
        fit: 'footprint',
      },
    },
  };
}

/** M4.3.1 model ids of `fakeTownVisuals` beyond `allWorldModels`. */
export const TOWN_MODEL_IDS = [
  'asset.town_well',
  'asset.bucket',
  'asset.gate_portcullis',
  'asset.banner',
  'asset.lantern_wall',
  'asset.barrel_apples',
  'asset.crate_produce',
  'asset.tree_oak_1_far',
  'asset.tree_oak_2_far',
  'asset.tree_pine_1_far',
] as const;

/** Every model of `fakeTownVisuals` as a box model (far trees: one part, the near ones two). */
export function allTownModels(): Record<string, LoadedModel> {
  const models = allWorldModels();
  for (const id of TOWN_MODEL_IDS) {
    models[id] = id.endsWith('_far') ? boxModel(id, [1, 4, 1], 1) : boxModel(id, [1, 2, 1], 2);
  }
  return models;
}

/** Every texture id of `fakeTownVisuals`. */
export const ALL_TOWN_TEXTURES = [...ALL_WORLD_TEXTURES, 'asset.tex_stone_wall'] as const;
