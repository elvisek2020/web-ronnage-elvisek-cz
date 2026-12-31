/**
 * M6.2 world terrain (docs/milestones/M6.2.md §10.2): the far mesh of the whole height field (one
 * draw call) plus lazy 64 m near tiles within `quality.terrainDetailM` of the camera focus (1 m
 * vertices near, 2 m farther out, skirts against cracks). At most one tile is built per frame
 * (nearest first), tiles beyond 1.3 × the distance are freed, and the far mesh is cut out where a
 * near tile stands (tile mask), so the two never overlap. Low quality draws flat vertex colours,
 * medium/high the textured channel shader (`terrain-world-material.ts`).
 */
import type {
  EnvironmentVisuals,
  GroundType,
  MapProp,
  TerrainDetail,
} from '@ronnage/content-schema';
import { Group, Mesh, type Material, type MeshLambertMaterial, type Texture } from 'three';
import type { AssetRegistry } from '../assets/asset-registry';
import type { AtmosphereUniforms } from '../atmosphere';
import { textureAnisotropy } from '../renderer';
import type { TerrainAssets } from '../terrain';
import { wetFallsOf } from './coast-ground';
import { saltWorksOf } from './region-ground';
import { bakeContactShadow } from './contact-shadow';
import { cracksRect, showCracks } from './crack-field';
import { VOLCANO_RECT } from './crater-net';
import { textureMeanLuminance } from './terrain-material';
import { SOUTH_TREES_Z } from './south-look';
import { seaFieldOf } from './sea-field';
import { drawOnceCovered } from '../warm-draw';
import { MASK_TEXEL_M, bakeTownGround, townGroundTexture } from './town-ground';
import { townPavingOf } from './town-paving';
import { FAR_CHUNK_M, FAR_FINE, type TerrainHeights } from './terrain-heights';
import {
  TERRAIN_TILE_M,
  LAND_ORDER,
  TILE_LANDS,
  tileBurns,
  tileOrder,
  rectsTouch,
  buildFarArrays,
  buildTileArrays,
  farChunkGeometries,
  farGeometry,
  planTerrainChannels,
  tileDistance,
  farMeshStride,
  tileGeometry,
  tileLand,
  tileStepFor,
  tileUnderSea,
  SUNK_TILE_STEP,
  type GroundRect,
  type TerrainChannelPlan,
  type TileLand,
  type TileStep,
} from './terrain-tiles';
import {
  DEFAULT_TERRAIN_DETAIL,
  createFarMaterial,
  createFlatTileMaterial,
  createTileMask,
  createTileMaterial,
  setTerrainLite,
  tileChannels,
  type TileChannel,
  type TileMask,
} from './terrain-world-material';

/** Tiles farther than this share of `terrainDetailM` are freed (hysteresis against churn). */
export const TILE_DISPOSE_FACTOR = 1.3;
/** The far mesh sits this much lower so it never pokes through a near tile edge (m). */
const FAR_SINK_M = 0.06;
/** The wanted tile set is re-evaluated once the focus moved this far (m). */
const REPLAN_MOVE_M = 4;

/** The subset of `RenderQuality` the world terrain follows. */
export interface WorldTerrainQuality {
  readonly terrain: 'flat' | 'textured';
  readonly terrainDetailM: number;
  /** Round 2: without the full post chain (medium) the lite tile shader is used. */
  readonly postProcessing?: 'none' | 'fxaa' | 'full';
}

export interface WorldTerrainOptions {
  readonly assets: TerrainAssets | null;
  readonly environment: EnvironmentVisuals | null;
  readonly uniforms: AtmosphereUniforms;
  /** Round 2: scene props whose footprints darken the ground (baked contact shadows). */
  readonly props?: readonly MapProp[];
}

export interface WorldTerrain {
  readonly group: Group;
  readonly plan: TerrainChannelPlan;
  setQuality(quality: WorldTerrainQuality): void;
  /**
   * Once per frame with the camera focus: builds at most one tile, frees far ones. True when it
   * built one (M4.15: called again within the frame budget while the world is covered).
   */
  update(focusX: number, focusZ: number): boolean;
  /** M4.15: the layer textures of a textured preset are still loading. */
  loadingTextures(): boolean;
  /** Tiles still to build around the last focus (0 = the near terrain is complete). */
  pendingTiles(): number;
  /** Built tiles (debug, tests). */
  builtTiles(): number;
  /**
   * Round 1: calls `listener` once the layer textures are loaded (at once if they already are),
   * with the loaded channel of a ground type (null = no texture). The mountain ring uses the rock
   * and grass layers so near ring and in-zone cliffs match.
   */
  whenTextured(listener: (layer: (type: GroundType) => TileChannel | null) => void): void;
  dispose(): void;
}

interface BuiltTile {
  readonly tx: number;
  readonly tz: number;
  step: TileStep;
  readonly mesh: Mesh;
  land: TileLand;
}

/** One material for each kind of tile. */
type LandMaterials = Readonly<Record<TileLand, MeshLambertMaterial>>;

/** M6.3: presets with at most this tile range (`low`) draw 1 m tiles of the coast only this near (m). */
const COAST_LITE_DETAIL_M = 150;
const COAST_LITE_NEAR_M = 40;

/** Tiles (tx, tz, step) wanted around a focus, nearest first. Pure. */
/** Round 4: tiles farther than this from the focus (m) use the lite shader on the full preset. */
export const LITE_TILE_M = 130;

export function wantedTiles(
  cols: number,
  rows: number,
  focusX: number,
  focusZ: number,
  detailM: number,
): Array<{ tx: number; tz: number; step: 1 | 2; distance: number }> {
  const out: Array<{ tx: number; tz: number; step: 1 | 2; distance: number }> = [];
  if (!(detailM > 0)) return out;
  const t0x = Math.max(0, Math.floor((focusX - detailM) / TERRAIN_TILE_M));
  const t1x = Math.min(cols - 1, Math.floor((focusX + detailM) / TERRAIN_TILE_M));
  const t0z = Math.max(0, Math.floor((focusZ - detailM) / TERRAIN_TILE_M));
  const t1z = Math.min(rows - 1, Math.floor((focusZ + detailM) / TERRAIN_TILE_M));
  for (let tz = t0z; tz <= t1z; tz++) {
    for (let tx = t0x; tx <= t1x; tx++) {
      const distance = tileDistance(tx, tz, focusX, focusZ);
      if (distance > detailM) continue;
      // M6.3: around the town the small tile range of `low` keeps its triangles for the houses, and
      // in the pass for the woods on both sides (every tile, also those north of the ridge).
      const coarse =
        detailM <= COAST_LITE_DETAIL_M &&
        Math.max(tz * TERRAIN_TILE_M, focusZ) >= SOUTH_TREES_Z &&
        distance > COAST_LITE_NEAR_M;
      out.push({ tx, tz, step: coarse ? 2 : tileStepFor(distance, detailM), distance });
    }
  }
  return out.sort((a, b) => a.distance - b.distance || a.tz - b.tz || a.tx - b.tx);
}

export function createWorldTerrain(
  heights: TerrainHeights,
  options: WorldTerrainOptions,
): WorldTerrain {
  const { ground } = heights;
  const group = new Group();
  group.name = 'terrain:world';
  const plan = planTerrainChannels(options.assets?.visuals ?? null);
  const contact =
    options.props && options.props.length > 0
      ? bakeContactShadow(
          options.props,
          heights.ground.cols,
          heights.ground.rows,
          heights.ground.cellSize,
        )
      : null;
  const detail: TerrainDetail = options.environment?.terrain_detail ?? DEFAULT_TERRAIN_DETAIL;
  const tileM = options.assets?.visuals.terrain.tile_m ?? 6;
  const tileCols = Math.ceil((ground.cols * ground.cellSize) / TERRAIN_TILE_M);
  const tileRows = Math.ceil((ground.rows * ground.cellSize) / TERRAIN_TILE_M);
  const mask: TileMask = createTileMask(tileCols, tileRows);
  const rockChannel = plan.channelOf.rock;
  // M6.3: setts, rings and slabs of a walled town, and sharp ground borders inside it.
  const layout = townPavingOf(options.props ?? []);
  const paving = layout ? { layout, channel: plan.channelOf.cobble } : null;
  const townMask = layout ? bakeTownGround(layout, ground, options.props ?? []) : null;
  const town = townMask ? { mask: townMask, texture: townGroundTexture(townMask) } : null;
  const hideCracks = showCracks(ground); // M4.18
  const coast = seaFieldOf(ground) ? wetFallsOf(options.props ?? []) : null;
  const works = coast ? saltWorksOf(options.props ?? []) : null;

  // The far mesh in 256 m chunks (frustum culled): full 4 m resolution on medium/high, every
  // other sample on low (built when first needed).
  const farSets = new Map<number, Mesh[]>();
  const farSet = (stride: number): Mesh[] => {
    let set = farSets.get(stride);
    if (!set) {
      const arrays = buildFarArrays(heights, 16, stride);
      const chunk = Math.max(
        1,
        Math.round(FAR_CHUNK_M / ((heights.field?.spacing ?? 16) * stride)),
      );
      const geometries = farChunkGeometries(arrays, chunk);
      const fine = geometries.findIndex(
        ({ boundingBox: box }) =>
          box?.min.x === FAR_FINE.x &&
          box.min.z === FAR_FINE.z &&
          box.max.x === FAR_FINE.x + FAR_CHUNK_M &&
          box.max.z === FAR_FINE.z + FAR_CHUNK_M,
      );
      if (stride > 1 && fine >= 0) {
        geometries[fine]?.dispose();
        const part = buildFarArrays(heights, 16, 1, { ...FAR_FINE, size: FAR_CHUNK_M });
        geometries[fine] = farGeometry(part);
      }
      set = geometries.map((geometry, i) => {
        const mesh = new Mesh(geometry);
        mesh.name = `terrain:far:${i}`;
        mesh.position.y = -FAR_SINK_M;
        mesh.renderOrder = LAND_ORDER.far;
        mesh.receiveShadow = true;
        mesh.visible = false;
        group.add(mesh);
        return mesh;
      });
      farSets.set(stride, set);
    }
    return set;
  };
  const farShaded = createFarMaterial(mask, { uniforms: options.uniforms, shaded: true });
  const farFlat = createFarMaterial(mask, { uniforms: options.uniforms, shaded: false });

  /** One triangle without a size, with everything a tile has. */
  const speckGeometry = tileGeometry({
    positions: new Float32Array(9),
    normals: new Float32Array(9).fill(1),
    colors: new Uint8Array(12),
    splatA: new Uint8Array(12),
    splatB: new Uint8Array(12),
    misc: new Uint8Array(12),
    region: new Uint8Array(12),
    index: new Uint16Array([0, 1, 2]),
    gridVertices: 3,
    minY: 0,
    maxY: 0,
  });
  const flatMaterials = {
    plain: createFlatTileMaterial(options.uniforms, false),
    fire: createFlatTileMaterial(options.uniforms, true),
  };
  let untextured: LandMaterials | null = null;
  let textured: LandMaterials | null = null;
  /** Round 4: the lite shader for tiles beyond `LITE_TILE_M` on the full preset (fill rate). */
  let texturedLite: LandMaterials | null = null;
  let focusAtX = Number.NaN;
  let focusAtZ = Number.NaN;
  let quality: WorldTerrainQuality = { terrain: 'flat', terrainDetailM: 140 };
  let loading = false;
  /** M4.15: the texture loads have finished, well or not. */
  let texturesDone = false;
  let disposed = false;
  const tiles = new Map<number, BuiltTile>();
  let wanted: ReturnType<typeof wantedTiles> = [];
  let planX = Number.NaN;
  let planZ = Number.NaN;
  let pending = 0;
  let loadedChannels: readonly TileChannel[] | null = null;
  const texturedListeners: Array<(layer: (type: GroundType) => TileChannel | null) => void> = [];
  const layerOf = (type: GroundType): TileChannel | null => {
    const channel = loadedChannels?.[plan.channelOf[type]];
    return channel?.texture ? channel : null;
  };

  const keyOf = (tx: number, tz: number) => tz * 4096 + tx;
  /** Where the town draws something of its own: the walls and the ground before the bridge. */
  const towns: readonly GroundRect[] = [
    ...(layout ? [layout.rect] : []),
    ...(townMask
      ? [
          {
            x0: townMask.x0,
            z0: townMask.z0,
            x1: townMask.x0 + townMask.cols * MASK_TEXEL_M,
            z1: townMask.z0 + townMask.rows * MASK_TEXEL_M,
          },
        ]
      : []),
  ];
  /** Where the ground burns: the volcano and the cracks of the waste. */
  const cracks = cracksRect();
  const fires: readonly GroundRect[] = [VOLCANO_RECT, ...(cracks ? [cracks] : [])];
  const landMaterials = (channels: readonly TileChannel[], lite: boolean): LandMaterials => {
    const make = (land: TileLand) => {
      const wild = land !== 'old' && land !== 'coast';
      const material = createTileMaterial(channels, detail, rockChannel, {
        uniforms: options.uniforms,
        anisotropy: textureAnisotropy(),
        ...(land === 'old' ? {} : { coast, works }),
        ...(land === 'town' ? { paving, town } : {}),
        fields: wild,
        regions: wild,
        fire:
          land === 'wild' ||
          (land === 'town' && towns.some((t) => fires.some((r) => rectsTouch(t, r)))),
      });
      setTerrainLite(material, lite);
      return material;
    };
    return {
      old: make('old'),
      coast: make('coast'),
      wild: make('wild'),
      town: make('town'),
    };
  };
  /**
   * Nobody waits for a shader: a hidden speck for each material, so the shaders of the other lands are made behind the loading screen too, and
   * are not missing on the first step over the border.
   */
  const specks: Mesh[] = [];
  const keepReady = (materials: Readonly<Record<string, Material>>) => {
    for (const [land, material] of Object.entries(materials)) {
      const speck = new Mesh(speckGeometry, material);
      speck.name = `terrain:speck:${land}`;
      speck.receiveShadow = true;
      speck.visible = false;
      specks.push(drawOnceCovered(speck));
      group.add(speck);
    }
  };
  const tileMaterials = (): LandMaterials | null => {
    if (quality.terrain !== 'textured') return null;
    return (
      textured ??
      (untextured ??= landMaterials(
        tileChannels(plan, [], detail, tileM, () => null),
        !fullPreset(),
      ))
    );
  };
  const fullPreset = () =>
    quality.postProcessing === undefined || quality.postProcessing === 'full';
  /** Material of a tile: on the full preset far tiles take the lite shader (round 4). */
  const materialFor = (tile: { tx: number; tz: number; land: TileLand }): Material => {
    const materials = tileMaterials();
    if (!materials)
      return tileBurns(tile.tx, tile.tz, fires) ? flatMaterials.fire : flatMaterials.plain;
    if (
      materials === textured &&
      texturedLite &&
      fullPreset() &&
      Number.isFinite(focusAtX) &&
      tileDistance(tile.tx, tile.tz, focusAtX, focusAtZ) > LITE_TILE_M
    )
      return texturedLite[tile.land];
    return materials[tile.land];
  };
  let flatReady = false;
  const applyMaterials = () => {
    if (quality.terrain !== 'textured' && !flatReady) {
      flatReady = true;
      keepReady(flatMaterials);
    }
    const lite = !fullPreset();
    for (const land of TILE_LANDS) {
      if (textured) setTerrainLite(textured[land], lite);
      if (untextured) setTerrainLite(untextured[land], lite);
    }
    for (const tile of tiles.values()) tile.mesh.material = materialFor(tile);
    // Round 2: the lite preset (medium) draws the far mesh at 8 m (tiles cover the near 220 m).
    const stride = farMeshStride(quality);
    farSet(stride);
    for (const [key, set] of farSets) {
      for (const mesh of set) {
        mesh.visible = key === stride;
        mesh.material = quality.terrain === 'textured' ? farShaded : farFlat;
      }
    }
  };

  const loadTextures = (registry: AssetRegistry) => {
    if (loading) return;
    loading = true;
    const loads = plan.textures.map((id) =>
      id
        ? registry.texture(id).then(
            (texture): Texture | null => texture,
            () => null,
          )
        : Promise.resolve(null),
    );
    void Promise.all(loads).then((list) => {
      texturesDone = true;
      if (disposed || !list.some((texture) => texture !== null)) return;
      const channels = tileChannels(plan, list, detail, tileM, textureMeanLuminance);
      textured = landMaterials(channels, !fullPreset());
      texturedLite = landMaterials(channels, true);
      keepReady(textured);
      keepReady(texturedLite);
      applyMaterials();
      loadedChannels = channels;
      for (const listener of texturedListeners.splice(0)) listener(layerOf);
    });
  };

  const freeTile = (key: number, tile: BuiltTile) => {
    tile.mesh.geometry.dispose();
    tile.mesh.removeFromParent();
    tiles.delete(key);
    mask.set(tile.tx, tile.tz, false);
  };

  const buildTile = (tx: number, tz: number, wantedStep: 1 | 2) => {
    const key = keyOf(tx, tz);
    // M6.3: the bed of the open sea is hidden by the water: 128 triangles instead of 8 192.
    const step: TileStep = tileUnderSea(heights, tx, tz) ? SUNK_TILE_STEP : wantedStep;
    const arrays = buildTileArrays(heights, plan, { tx, tz, step }, contact, layout);
    const geometry = tileGeometry(arrays);
    const land = tileLand({ tx, tz }, arrays, plan, towns, fires);
    const existing = tiles.get(key);
    if (existing) {
      existing.mesh.geometry.dispose();
      existing.mesh.geometry = geometry;
      existing.step = step;
      existing.land = land;
      existing.mesh.material = materialFor(existing);
      return;
    }
    const mesh = new Mesh(geometry, materialFor({ tx, tz, land }));
    mesh.name = `terrain:tile:${tx},${tz}`;
    mesh.receiveShadow = true;
    mesh.renderOrder = tileOrder(tileDistance(tx, tz, focusAtX, focusAtZ));
    group.add(mesh);
    tiles.set(key, { tx, tz, step, mesh, land });
    mask.set(tx, tz, true);
  };

  return {
    group,
    plan,
    setQuality(next) {
      const detailChanged = next.terrainDetailM !== quality.terrainDetailM;
      quality = {
        terrain: next.terrain,
        terrainDetailM: next.terrainDetailM,
        ...(next.postProcessing !== undefined ? { postProcessing: next.postProcessing } : {}),
      };
      if (quality.terrain === 'textured' && options.assets) loadTextures(options.assets.registry);
      applyMaterials();
      if (detailChanged) planX = Number.NaN;
    },
    update(focusX, focusZ) {
      if (disposed) return false;
      const moved = Math.hypot(focusX - planX, focusZ - planZ);
      if (!(moved < REPLAN_MOVE_M)) {
        planX = focusX;
        planZ = focusZ;
        wanted = wantedTiles(tileCols, tileRows, focusX, focusZ, quality.terrainDetailM);
        const limit = quality.terrainDetailM * TILE_DISPOSE_FACTOR;
        focusAtX = focusX;
        focusAtZ = focusZ;
        for (const [key, tile] of tiles) {
          const distance = tileDistance(tile.tx, tile.tz, focusX, focusZ);
          if (distance > limit) freeTile(key, tile);
          else {
            tile.mesh.material = materialFor(tile);
            tile.mesh.renderOrder = tileOrder(distance);
          }
        }
      }
      // Build (or re-step) the nearest tile that is missing: at most one per frame.
      pending = 0;
      let next: (typeof wanted)[number] | null = null;
      for (const entry of wanted) {
        const tile = tiles.get(keyOf(entry.tx, entry.tz));
        // A tile already built finer than wanted stays (no churn while walking away).
        if (
          tile &&
          (tile.step === entry.step ||
            tile.step === SUNK_TILE_STEP ||
            (tile.step === 1 && entry.step === 2))
        )
          continue;
        pending++;
        next ??= entry;
      }
      if (next) {
        buildTile(next.tx, next.tz, next.step);
        pending--;
      }
      return next !== null;
    },
    loadingTextures: () => quality.terrain === 'textured' && loading && !texturesDone,
    pendingTiles: () => pending,
    builtTiles: () => tiles.size,
    whenTextured(listener) {
      if (loadedChannels) listener(layerOf);
      else texturedListeners.push(listener);
    },
    dispose() {
      disposed = true;
      for (const [key, tile] of tiles) freeTile(key, tile);
      for (const set of farSets.values()) {
        // The chunks of a set share their vertex attributes: dispose every chunk geometry.
        for (const mesh of set) mesh.geometry.dispose();
      }
      farShaded.dispose();
      farFlat.dispose();
      flatMaterials.plain.dispose();
      flatMaterials.fire.dispose();
      for (const materials of [untextured, textured, texturedLite])
        if (materials) for (const land of TILE_LANDS) materials[land].dispose();
      for (const speck of specks) speck.removeFromParent();
      speckGeometry.dispose();
      mask.dispose();
      town?.texture.dispose();
      hideCracks();
      group.removeFromParent();
    },
  };
}
