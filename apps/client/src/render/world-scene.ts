import {
  createFloorField,
  type EnvironmentVisuals,
  type WorldGuide,
  type WorldGuideArea,
  type WorldVisuals,
  type ZoneScene,
} from '@ronnage/content-schema';
import {
  BoxGeometry,
  CircleGeometry,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Group,
  Mesh,
  MeshLambertMaterial,
  PlaneGeometry,
  RepeatWrapping,
  Scene,
  type BufferGeometry,
  type Material,
  type Texture,
  type Vector3,
} from 'three';
import { sharedAssetRegistry, type AssetRegistry } from './assets/asset-registry';
import { renderCatalog } from './assets/catalog';
import { createAtmosphere, registerNightLight, type Atmosphere } from './atmosphere';
import type { WallsOnRay } from './camera-rig';
import { defaultEnvironment } from './lighting';
import { buildSignposts, type LabelText, type Signposts } from './signposts';
import { propSize, syncPropAtmosphere } from './props';
import { bakedNpcGuide } from '../npc/npc-guide';
import { bakedWorldGuide } from '../world-guide';
import { stallGoods } from './npc-kits';
import { DEFAULT_RENDER_QUALITY, type RenderQuality } from './render-quality';
import { createTerrainHeights, heightAt as terrainHeightAt, type TerrainHeights } from './terrain';
import { cameraWallsOf, visitWalls, type CameraWall } from './world/camera-walls';
import { fireflyGround } from './world/firefly-ground';
import { coverContext, createGroundCover, type GroundCoverLayer } from './world/ground-cover';
import { createCropRows } from './world/crop-rows';
import { createLandmarks, type Landmarks } from './world/landmarks';
import { createLowStreaks } from './world/low-streaks';
import {
  createMountainRing,
  disposeMountainRing,
  landWithMountains,
  setRingTextures,
} from './world/mountain-ring';
import { NIGHT_LIGHT_MODELS } from './world/region-props';
import { isBowlFire } from '../encounters/encounter-guide';
import { createSea, zoneOpenings, type SeaLayer } from './world/sea';
import { seaSidesOf } from './world/sea-field';
import { riseOf, tidalBoats } from './tide/boats';
import { lowWaterOf } from './tide/low-water';
import { createMeadowPatches } from './world/meadow-patches';
import { ridgeScreenOf, type RidgeScreen, type ScreenBox } from './world/ridge-screen';
import { createRoadMarks } from './world/road-marks';
import { isSeaRock } from './world/sea-rocks';
import { fallRocksOf } from './world/fall-rocks';
import { townPavingOf } from './world/town-paving';
import { createWaterfalls, type Waterfalls } from './world/waterfalls';
import { createPropLayer, type PropLayer } from './world/prop-layer';
import { VEGETATION_MODELS, createScatterLayer, type ScatterLayer } from './world/scatter-layer';
import { createWaterLayer, type WaterLayer } from './world/water-layer';
import { createWorldTerrain, type WorldTerrain } from './world/world-terrain';
import type { SeePoint } from './world/see-through';
import { createTownLayer } from './town/town-layer';
import { createTownLife } from './town/town-life';
import { createFameTotems } from './fame-totems';
import { createCastle } from './town/castle-layer';
import { createCastleCrag, openIn } from './town/castle-crag';
import { createTownFade } from './town/town-material';
import { isTownProp } from './town/town-models';
import { planTownSectors } from './town/town-plan';
import { TOWN_SECTOR_M, type TownContext, type TownPart, type TownSector } from './town/types';
import type { CollisionGrid } from '@ronnage/shared';
import { COVERED_BUILD_BUDGET_MS, worldCover } from './world-cover';
import { loadMapCollision } from './zone-collision';

/** Meadow beyond the zone edge so the horizon never shows the void (fog hides the rim). */
const OUTER_GROUND_RADIUS = 160;
/** Share of the camera→focus way where the vegetation detail is centred (round 2). */
const SCATTER_LOD_PULL = 0.25;
const PREVIEW_GROUND_SIZE = 240;
/** The outer meadow sinks below the stream bed once a zone map is drawn on top of it. */
const OUTER_GROUND_Y_PLACEHOLDER = -0.05;
const OUTER_GROUND_Y_UNDER_MAP = -0.7;

/** M6.3: highest point of the town: the lamp of the lighthouse on its rock (m). */
const TOWN_TOP_M = 48;

/** Everybody who stands in the town, for the market stalls (`low` draws only the residents); nothing in a build without people. */
function townPeople(folk: readonly { x: number; z: number }[] | undefined) {
  const guide = bakedNpcGuide();
  // (every zone's people, like the other guide lookups: there is one zone).
  if (!guide) return {};
  // M6.5: whoever walks keeps no stall open; it may be far away.
  const residents = Object.values(guide.zones)
    .flat()
    .filter(({ walk }) => !walk);
  return { residents, people: [...residents, ...(folk ?? [])] };
}

/** The box around the town sectors for the border ridge; null without a town. */
function townBoxOf(sectors: readonly TownSector[]): ScreenBox | null {
  if (sectors.length === 0) return null;
  const half = TOWN_SECTOR_M / 2;
  return {
    x0: Math.min(...sectors.map((sector) => sector.x)) - half,
    x1: Math.max(...sectors.map((sector) => sector.x)) + half,
    z0: Math.min(...sectors.map((sector) => sector.z)) - half,
    z1: Math.max(...sectors.map((sector) => sector.z)) + half,
    top: TOWN_TOP_M,
  };
}

/** Textured outer meadow: a little darker than the zone grass, so the zone edge still reads. */
const OUTER_TEXTURED_COLOR = 0xc4ccb4;

/** Shipped world assets (M4.3); null = procedural look only (tests, bundles without assets). */
export interface WorldSceneAssets {
  readonly registry: AssetRegistry;
  readonly visuals: WorldVisuals;
}

export interface WorldSceneOptions {
  /** Defaults to the baked render catalog with the page-wide asset registry. */
  readonly assets?: WorldSceneAssets | null;
  /**
   * M4.3.1 lights, sky, fog colour, terrain/water detail and ground cover; defaults to the baked
   * catalog's environment, null = the M4.3 look (fixed lights, flat sky colour).
   */
  readonly environment?: EnvironmentVisuals | null;
  /**
   * M6.2: zone areas for the landmarks (Black Watch beacon, Ash Cauldron glow, Bílá stužka rainbow);
   * defaults to the baked world guide, null = none.
   */
  readonly guide?: WorldGuide | null;
}

/** Every waystone of every zone of a guide (awakening lookups by id). */
export function guideWaystonesOf(
  guide: WorldGuide | null,
): Array<{ id: string; x: number; z: number }> {
  if (!guide) return [];
  return Object.values(guide.zones).flatMap((zone) => zone.waystones ?? []);
}

/** Every area of every zone of a guide (landmark lookups by area id; M6.2 has one zone). */
export function guideAreasOf(guide: WorldGuide | null): WorldGuideArea[] {
  if (!guide) return [];
  return Object.values(guide.zones).flatMap((zone) => zone.areas);
}

/** The baked catalog's world visuals with the shared registry (null without a catalog). */
export function defaultWorldAssets(): WorldSceneAssets | null {
  const catalog = renderCatalog();
  return catalog ? { registry: sharedAssetRegistry(), visuals: catalog.visuals.world } : null;
}

/** Whether a quality preset draws anything from shipped world assets (else nothing is fetched). */
export function usesWorldAssets(quality: RenderQuality): boolean {
  return quality.terrain === 'textured' || quality.propModels;
}

/**
 * Texture offset that keeps the outer meadow's texture fixed in the world while the disc follows
 * the camera (disc of `radius` m at (x, z), UVs 0–1 across its diameter, `tileM` per repeat).
 */
export function outerMeadowOffset(
  x: number,
  z: number,
  radius: number,
  tileM: number,
): { u: number; v: number } {
  const fract = (value: number) => value - Math.floor(value);
  return { u: fract((x - radius) / tileM), v: fract((-z - radius) / tileM) };
}

/** Zone extent and spawn point (the subset of `ZoneInfo` the scene needs). */
export interface ZoneLayout {
  /** M4.13: zone id (`zone.greenhollow`), the stones of the world guide above which labels float. */
  id?: string;
  width: number;
  depth: number;
  spawnX: number;
  spawnZ: number;
}

export interface WorldScene {
  readonly scene: Scene;
  /**
   * M6.2 (ADR 0041): sun, sky, fog, day cycle and the shared shader uniforms (W4,
   * render/atmosphere). The world scene forwards focus, per-frame and quality calls to it.
   */
  readonly atmosphere: Atmosphere;
  /** Places the scene at the spawn point; the placeholder scenery stands there if it is used. */
  placeZone(zone: ZoneLayout): void;
  /**
   * Draws the zone map (terrain, props and signposts); null = a zone without a map, or its map could
   * not be loaded: the placeholder ground and scenery. M6.2: `collision` is the map's collision
   * grid; the rock relief never reshapes its walkable cells. Without it the grid handed in earlier
   * (`setCollisionGrid`) is used when it matches the map, otherwise the terrain has no rock relief
   * (walkable ground must never be drawn lifted).
   */
  setZoneScene(scene: ZoneScene | null, collision?: CollisionGrid | null): void;
  /**
   * Ground height at a world point: M6.2 the one surface height of the client (height field + M4.3
   * cosmetic noise, never below water; `terrain.ts` `heightAt`), 0 on the placeholder.
   */
  heightAt(x: number, z: number): number;
  /** H1 (ADR 0102): the land without the floors of `map.floors`: for the camera, to which a battlement is no hill. */
  landAt(x: number, z: number): number;
  /** M4.14: solid buildings on a horizontal ray (`CameraRig.setWalls`); none on the placeholder. */
  wallsOnRay: WallsOnRay;
  /**
   * M6.2: the zone's height model (null on the placeholder), e.g. for picking (`input/pointer.ts`
   * ray-marches it) and the atlas relief.
   */
  heights(): TerrainHeights | null;
  /**
   * M6.2: the collision grid of the current zone (decorative fill of blocked slopes). The scene also
   * loads it itself from the build module; the world view forwards the one the app loaded.
   */
  setCollisionGrid(grid: CollisionGrid | null): void;
  /**
   * M6.2 (§10.7, photo mode readiness): terrain tiles and vegetation sectors still to build around
   * the focus (0 = the scene around the camera is complete).
   */
  pendingWork(): number;
  /** M4.15: `setZoneScene` was called: the map or the placeholder is up. */
  readonly settled: boolean;
  /**
   * M4.15 (loading screen): files the picture around (x, z) still waits for: ground textures, plant
   * kinds in range and prop models within `radius` m. A failed load does not count.
   */
  loadingNear(x: number, z: number, radius: number): number;
  /**
   * M6.2 (§10.4): positions of the waystones the own character discovered (their light beams turn
   * turquoise, the others stay pale); null = all (photo mode, the default until called).
   */
  setDiscoveredWaystones(points: ReadonlyArray<{ x: number; z: number }> | null): void;
  /** Same as `setDiscoveredWaystones`, by waystone id (world guide; unknown ids are ignored). */
  setDiscoveredWaystoneIds(ids: ReadonlySet<string>): void;
  /** M6.2 (§12.2): the waystone `id` (world guide) awakens: its beam flares up (no-op if unknown). */
  playWaystoneAwakening(waystoneId: string): void;
  /** M6.1: the beacon of the watch burns turquoise (lit by the own character) or ember. */
  setBeacon(lit: boolean): void;
  /** M6.1: the beams of all stones rise and are seen across the zone for a few seconds. */
  callStones(): void;
  /** Keeps the sun's shadow frustum around the point the camera looks at. */
  focus(x: number, z: number): void;
  /**
   * M4.3.1 (docs/milestones/M4.3.1.md §4.5): once per frame after `focus`, with the camera
   * position and the point the camera follows (own character, else the zone's home point). The
   * sky dome follows the camera, ground cover cells follow the focus, props get tree LOD and roof
   * fade (`PropLayer.updateView`). Cheap; never allocates per frame. M6.3: `others` = the target and
   * the attackers of the own character, trees in front of them dissolve too. M6.5: `worldMs` = the time the sky shows.
   */
  updateView(
    camera: Vector3,
    focus: Vector3,
    others?: readonly SeePoint[],
    dtS?: number,
    worldMs?: number,
  ): void;
  /**
   * Graphics quality (M4.4 §4.3): sun shadows on/off, shadow map size, fog distances; M4.3:
   * textured terrain, water and outer meadow, GLB props, vegetation density, water animation.
   */
  setQuality(quality: RenderQuality): void;
}

const materials = {
  ground: new MeshLambertMaterial({ color: 0x6f8f4e, flatShading: true }),
  /** Outside the playable area: a darker, wilder meadow marks the zone edge. */
  wild: new MeshLambertMaterial({ color: 0x5a7740, flatShading: true }),
  path: new MeshLambertMaterial({ color: 0xa08a63, flatShading: true }),
  bark: new MeshLambertMaterial({ color: 0x6b4a2f, flatShading: true }),
  leaves: new MeshLambertMaterial({ color: 0x3f6b35, flatShading: true }),
  rock: new MeshLambertMaterial({ color: 0x8a8d91, flatShading: true }),
  stone: new MeshLambertMaterial({ color: 0xc9c2b2, flatShading: true }),
  crate: new MeshLambertMaterial({ color: 0x9b7442, flatShading: true }),
};

function mesh(geometry: BufferGeometry, material: Material, x: number, y: number, z: number): Mesh {
  const m = new Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function tree(x: number, z: number, scale: number): Group {
  const group = new Group();
  group.add(mesh(new CylinderGeometry(0.25, 0.35, 1.6, 6), materials.bark, 0, 0.8, 0));
  group.add(mesh(new ConeGeometry(1.4, 2.6, 7), materials.leaves, 0, 2.6, 0));
  group.add(mesh(new ConeGeometry(1.0, 2.0, 7), materials.leaves, 0, 3.7, 0));
  group.position.set(x, 0, z);
  group.scale.setScalar(scale);
  return group;
}

/** Spawn-point ring of standing stones: the visual centre of the placeholder zone. */
function stoneCircle(radius: number, count: number): Group {
  const group = new Group();
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2;
    const stone = mesh(
      new BoxGeometry(0.6, 1.8, 0.4),
      materials.stone,
      Math.cos(angle) * radius,
      0.9,
      Math.sin(angle) * radius,
    );
    stone.rotation.y = -angle;
    group.add(stone);
  }
  return group;
}

// Hand-placed so the scene is identical on every load (no gameplay meaning).
const TREES: ReadonlyArray<readonly [x: number, z: number, scale: number]> = [
  [-12, -8, 1.2],
  [-15, -2, 1],
  [-10, 6, 1.4],
  [-18, 9, 1.1],
  [9, -14, 1.3],
  [14, -9, 1],
  [18, -3, 1.2],
  [12, 11, 1.5],
  [6, 16, 1],
  [-5, 17, 1.2],
  [-20, -15, 1.4],
  [22, 14, 1.3],
  [0, -20, 1.1],
  [-24, 3, 1.5],
  [25, -12, 1.2],
];
const ROCKS: ReadonlyArray<readonly [x: number, z: number, size: number]> = [
  [-6, -11, 1.1],
  [7, 7, 0.8],
  [-9, 1, 0.6],
  [11, -4, 1.3],
  [3, -9, 0.7],
  [-3, 10, 0.9],
];
const CRATES: ReadonlyArray<readonly [x: number, y: number, z: number]> = [
  [5, 0.45, 3],
  [6, 0.45, 3.1],
  [5.5, 1.35, 3.05],
];

/** The collision grid covers exactly the scene's map (same size), so its cells are the map's. */
function gridFitsScene(grid: CollisionGrid, scene: ZoneScene): boolean {
  return (
    Math.abs(grid.cols * grid.cellSize - scene.width_m) < 1e-6 &&
    Math.abs(grid.rows * grid.cellSize - scene.depth_m) < 1e-6
  );
}

/**
 * The world scene: the zone's map, or for a zone without one a low-poly placeholder (meadow, path,
 * trees, rocks, a stone circle and a few crates around the spawn point, decoration only). M4.15:
 * until `setZoneScene` says which of the two it is, only the sky is there.
 * `label` translates the signpost texts of zone maps (i18n keys).
 */
export function createWorldScene(
  label: LabelText = (key) => key,
  options: WorldSceneOptions = {},
): WorldScene {
  const assets = options.assets === undefined ? defaultWorldAssets() : options.assets;
  const environment =
    options.environment === undefined ? defaultEnvironment() : options.environment;
  const guide = options.guide === undefined ? bakedWorldGuide() : options.guide;
  let quality: RenderQuality = DEFAULT_RENDER_QUALITY;
  const scene = new Scene();
  // M6.2: lights, sky dome and fog live in the atmosphere (render/atmosphere, W4).
  const atmosphere = createAtmosphere(scene, environment);

  // The outer meadow follows the focus; the zone ground covers exactly the playable area.
  const outerGround = new Mesh(new CircleGeometry(OUTER_GROUND_RADIUS, 48), materials.wild);
  outerGround.rotation.x = -Math.PI / 2;
  outerGround.position.y = OUTER_GROUND_Y_PLACEHOLDER;
  outerGround.receiveShadow = true;
  scene.add(outerGround);

  const zoneGround = new Mesh(new PlaneGeometry(1, 1), materials.ground);
  zoneGround.rotation.x = -Math.PI / 2;
  zoneGround.receiveShadow = true;
  // Until a zone is known (login screens) a generous meadow around the origin.
  zoneGround.scale.set(PREVIEW_GROUND_SIZE, PREVIEW_GROUND_SIZE, 1);
  scene.add(zoneGround);

  const scenery = new Group();
  const path = new Mesh(new BoxGeometry(2.4, 0.04, 60), materials.path);
  path.position.set(0, 0.02, 15);
  path.receiveShadow = true;
  scenery.add(path);
  scenery.add(stoneCircle(4, 8));
  for (const [x, z, scale] of TREES) scenery.add(tree(x, z, scale));
  for (const [x, z, size] of ROCKS) {
    scenery.add(mesh(new DodecahedronGeometry(size, 0), materials.rock, x, size * 0.6, z));
  }
  for (const [x, y, z] of CRATES) {
    scenery.add(mesh(new BoxGeometry(0.9, 0.9, 0.9), materials.crate, x, y, z));
  }
  // M4.15: the placeholder waits for an explicit `setZoneScene(null)`.
  scenery.visible = false;
  zoneGround.visible = false;
  outerGround.visible = false;
  scene.add(scenery);

  // M4.3: textured outer meadow (loaded on the first textured preset; the flat one until then).
  let outerTextured: { material: MeshLambertMaterial; map: Texture; tileM: number } | null = null;
  let outerLoading = false;
  const placeOuterTexture = () => {
    if (!outerTextured) return;
    const { u, v } = outerMeadowOffset(
      outerGround.position.x,
      outerGround.position.z,
      OUTER_GROUND_RADIUS,
      outerTextured.tileM,
    );
    outerTextured.map.offset.set(u, v);
  };
  const applyOuter = () => {
    outerGround.material =
      quality.terrain === 'textured' && outerTextured ? outerTextured.material : materials.wild;
  };
  const loadOuter = (source: WorldSceneAssets) => {
    if (outerLoading) return;
    outerLoading = true;
    const tileM = source.visuals.terrain.tile_m;
    source.registry.texture(source.visuals.terrain.outer).then(
      (shared) => {
        const map = shared.clone();
        map.wrapS = RepeatWrapping;
        map.wrapT = RepeatWrapping;
        const repeats = (OUTER_GROUND_RADIUS * 2) / tileM;
        map.repeat.set(repeats, repeats);
        map.needsUpdate = true;
        outerTextured = {
          map,
          tileM,
          material: new MeshLambertMaterial({
            map,
            color: OUTER_TEXTURED_COLOR,
            flatShading: true,
          }),
        };
        placeOuterTexture();
        applyOuter();
      },
      () => {},
    );
  };

  let map: {
    id: string;
    heights: TerrainHeights;
    /** Where feet, light and marks are: the floors of `map.floors` over the land (H1). */
    heightAt: (x: number, z: number) => number;
    terrain: WorldTerrain;
    water: WaterLayer;
    ring: Mesh;
    props: PropLayer;
    signposts: Signposts;
    cover: GroundCoverLayer | null;
    scatter: ScatterLayer;
    landmarks: Landmarks;
    waterfalls: Waterfalls;
    /** M6.3: the open sea beyond the southern edge (null = mountains all around). */
    sea: SeaLayer | null;
    /** M6.3: town kit and town life (empty for a map without town props). */
    town: readonly TownPart[];
    lights: Array<() => void>;
    walls: CameraWall[];
    /** M6.3: what the border ridge hides, and the town it hides as a whole. */
    screen: RidgeScreen | null;
    townGroup: Group;
    townBox: ScreenBox | null;
  } | null = null;
  const eye = { x: 0, y: 0, z: 0 };
  const behindRidge = (box: ScreenBox) => map?.screen?.hides(eye, box) ?? false;
  let discovered: ReadonlyArray<{ x: number; z: number }> | null = null;
  let collision: CollisionGrid | null = null;
  let beaconLit = false; // M6.1
  const focus = (x: number, z: number) => {
    // M6.2: the sun's shadow frustum sits on the terrain under the focus.
    atmosphere.focus(x, z, map ? map.heightAt(x, z) : 0);
    outerGround.position.x = x;
    outerGround.position.z = z;
    placeOuterTexture();
  };
  focus(0, 0);

  let zoneHasArea = true;
  let settled = false;
  /** Applies the M4.3 quality fields to the map and starts the asset loads they need. */
  const applyAssetQuality = () => {
    if (assets && quality.terrain === 'textured') loadOuter(assets);
    applyOuter();
    if (!map) return;
    if (assets && usesWorldAssets(quality)) assets.registry.prefetch('world');
    map.terrain.setQuality(quality);
    map.water.setQuality(quality);
    map.props.setQuality(quality);
    map.cover?.setQuality(quality);
    map.scatter.setQuality(quality);
    map.landmarks.setQuality(quality);
    map.waterfalls.setQuality(quality);
    map.sea?.setQuality(quality);
    for (const part of map.town) part.setQuality(quality);
  };
  const showPlaceholder = (show: boolean) => {
    scenery.visible = show;
    zoneGround.visible = show && zoneHasArea;
    // M6.2: a zone map brings its mountain ring; the outer meadow is only the placeholder's.
    outerGround.visible = show;
    outerGround.position.y = show ? OUTER_GROUND_Y_PLACEHOLDER : OUTER_GROUND_Y_UNDER_MAP;
  };

  return {
    scene,
    atmosphere,
    placeZone(zone) {
      scenery.position.set(zone.spawnX, 0, zone.spawnZ);
      zoneGround.scale.set(zone.width, zone.depth, 1);
      zoneGround.position.set(zone.width / 2, 0, zone.depth / 2);
      zoneHasArea = zone.width > 0 && zone.depth > 0;
      showPlaceholder(settled && map === null);
      focus(zone.spawnX, zone.spawnZ);
    },
    setZoneScene(zoneScene, sceneCollision) {
      settled = true;
      if (map && zoneScene && map.id === zoneScene.id) return;
      if (map) {
        map.terrain.dispose();
        map.water.dispose();
        disposeMountainRing(map.ring);
        map.props.dispose();
        map.signposts.dispose();
        map.cover?.dispose();
        map.scatter.dispose();
        map.landmarks.dispose();
        map.waterfalls.dispose();
        map.sea?.dispose();
        for (const part of map.town) part.dispose();
        map.townGroup.removeFromParent();
        for (const remove of map.lights) remove();
        map = null;
        atmosphere.setBiomeSampler(null);
        atmosphere.setFireflyMask(null);
      }
      if (zoneScene) {
        // M6.2 (docs/milestones/M6.2.md §10): one height model for terrain, water, props, figures.
        // Review fix: walkable cells keep the raw field (the rock relief only reshapes blocked rock).
        const grid = sceneCollision ?? collision;
        const reliefGrid = grid && gridFitsScene(grid, zoneScene) ? grid : null;
        if (reliefGrid) collision = reliefGrid;
        const heights = createTerrainHeights(zoneScene, undefined, {
          collision: reliefGrid,
          seaLevelM: lowWaterOf(zoneScene),
        });
        const floors = createFloorField(zoneScene.floors);
        const heightAt = (x: number, z: number) =>
          floors.at(x, z) ?? terrainHeightAt(heights, x, z);
        const uniforms = atmosphere.uniforms;
        const terrain = createWorldTerrain(heights, {
          assets,
          environment,
          uniforms,
          props: zoneScene.props,
        });
        const water = createWaterLayer(heights, {
          uniforms,
          environment,
          flowMps: assets?.visuals.water.flow_mps ?? 0.12,
          props: zoneScene.props,
        });
        const width = zoneScene.width_m;
        const depth = zoneScene.depth_m;
        const backdrop = zoneScene.props.filter(
          (prop) => prop.x < 0 || prop.z < 0 || prop.x > width || prop.z > depth,
        );
        // Round 2: the massif steps back behind foothills near the zone's start town.
        // (every zone's start town, like the other guide lookups: M6.2 has one zone).
        const towns = Object.values(guide?.zones ?? {}).flatMap((zone) =>
          zone.town ? [zone.town] : [],
        );
        const openings = zoneOpenings(heights.ground);
        const ring = createMountainRing(
          width,
          depth,
          heights.fieldAt,
          backdrop,
          uniforms,
          towns,
          openings,
          seaSidesOf(heights.ground),
        );
        // M6.3: rocks out in the sea are drawn by the sea layer, the others by the vegetation layer.
        const crags = new Set(zoneScene.props.filter((prop) => isSeaRock(prop, heights)));
        const sea = createSea(heights, openings, uniforms, [...crags]);
        // M6.3: the rock beside a fall of the coast belongs to its cliff (`fall-rocks.ts`).
        const cliff = new Set(fallRocksOf(zoneScene.props));
        // Round 1: near ring faces share the terrain's rock and grass textures (medium/high).
        terrain.whenTextured((layer) => {
          const rock = layer('rock');
          const grass = layer('grass');
          setRingTextures(
            ring,
            rock?.texture ? { texture: rock.texture, mean: rock.mean } : null,
            grass?.texture ? { texture: grass.texture, mean: grass.mean } : null,
          );
        });
        // M6.2: hand-placed trees, bushes, rocks and reeds join the vegetation layer (merged sectors,
        // near GLB set): the prop layer draws the buildings, ruins and the rest.
        const traders = Object.values(bakedNpcGuide()?.zones ?? {}).flat();
        // M6.3: town props belong to render/town. They come after every older prop in the map, so
        // the indices (variants, jitter) of the others do not move.
        const ordinary = {
          ...zoneScene,
          props: zoneScene.props.filter(
            // R2.4: the fire bowls of the encounters are drawn by their own layer, with their own light.
            (prop) => !isTownProp(prop) && prop.model !== 'fame_totem' && !isBowlFire(prop),
          ),
        };
        const props = createPropLayer(ordinary, heightAt, assets, {
          skipModels: VEGETATION_MODELS,
          stallGoods: (x, z) => stallGoods(traders, x, z),
        });
        // M6.3 (docs/milestones/M6.3.md §6): the town kit (W3) and light and life (W4).
        // P1: the boats the tide lifts belong to `render/tide`.
        const riseAt = lowWaterOf(zoneScene) === null ? null : riseOf(zoneScene);
        const tidal = new Set(riseAt ? tidalBoats(zoneScene.props, riseAt) : []);
        const sectors = planTownSectors(zoneScene.props.filter((prop) => !tidal.has(prop)));
        const townContext: TownContext = {
          scene: zoneScene,
          sectors,
          heightAt,
          waterLevelAt: heights.waterLevelAt,
          uniforms,
          assets,
          fade: createTownFade(),
          layers: { value: null },
          ...townPeople(assets?.visuals.townsfolk),
        };
        const townParts =
          sectors.length > 0
            ? [
                createTownLayer(townContext),
                createTownLife(townContext),
                createLowStreaks(townContext),
              ]
            : [];
        const town = [
          ...townParts,
          // Far north of the town, so not in `townParts` either (H1).
          createCastle(townContext, heights.fieldAt),
          createCastleCrag(townContext, heights.fieldAt, reliefGrid && openIn(reliefGrid)),
          createCropRows(heights.ground, heightAt, uniforms),
          // Not in `townParts`: they stand all over the zone, not behind the border ridge.
          createFameTotems(zoneScene.props, { heightAt, uniforms }),
          ...(sea
            ? [
                createMeadowPatches(
                  heights,
                  uniforms,
                  townPavingOf(zoneScene.props),
                  zoneScene.props,
                ),
                createRoadMarks(heights.ground, zoneScene.props, heightAt),
              ]
            : []),
        ];
        const signposts = buildSignposts(zoneScene, label, heightAt);
        const scatter = createScatterLayer(heights, {
          uniforms,
          registry: assets?.registry ?? null,
          visuals: assets?.visuals ?? null,
          props: sea
            ? zoneScene.props.filter((prop) => !crags.has(prop) && !cliff.has(prop))
            : zoneScene.props,
        });
        scatter.setCollision(collision);
        const areas = guideAreasOf(guide);
        const landmarks = createLandmarks(zoneScene, heightAt, {
          uniforms,
          areas,
          volcano: assets?.visuals.volcano,
          registerNightLight,
        });
        landmarks.setDiscovered(discovered);
        landmarks.setBeacon(beaconLit);
        const waterfalls = createWaterfalls(
          zoneScene,
          heightAt,
          uniforms,
          areas,
          heights.waterLevelAt,
          {
            landAt: landWithMountains(heights, ring, backdrop, width, depth),
            isOpen: reliefGrid ? openIn(reliefGrid) : undefined,
          },
        );
        // Campfires light their surroundings at night (W4's light pool).
        const lights = zoneScene.props
          .filter((prop) => NIGHT_LIGHT_MODELS.has(prop.model) && !isBowlFire(prop))
          .map((prop) =>
            registerNightLight(
              prop.x,
              heightAt(prop.x, prop.z) + propSize(prop).height * 0.8,
              prop.z,
              0xff9a4a,
              9,
            ),
          );
        scene.add(
          terrain.group,
          water.group,
          ring,
          props.group,
          signposts.group,
          scatter.group,
          landmarks.group,
          waterfalls.group,
        );
        if (sea) scene.add(sea.group);
        for (const part of town) scene.add(part.group);
        // M6.3: hidden together behind the border ridge (`ridge-screen.ts`).
        const townGroup = new Group();
        townGroup.name = 'town';
        for (const part of townParts) townGroup.add(part.group);
        scene.add(townGroup);
        // M4.3.1 ground cover: only with an environment and shipped assets (models load lazily).
        const cover =
          environment && assets
            ? createGroundCover(
                coverContext(
                  heights.ground,
                  heightAt,
                  zoneScene.props,
                  environment.ground_cover,
                  heights.biomeAt,
                  waterfalls.isWet,
                ),
                assets.registry,
                // M6.3: the one animation clock, so photo mode `freeze=1` stops the grass too.
                () => atmosphere.uniforms.uTime.value * 1000,
              )
            : null;
        if (cover) scene.add(cover.group);
        if (heights.biome) atmosphere.setBiomeSampler(heights.biomeAt);
        atmosphere.setFireflyMask(fireflyGround(zoneScene));
        map = {
          id: zoneScene.id,
          heights,
          heightAt,
          terrain,
          water,
          ring,
          props,
          signposts,
          cover,
          scatter,
          landmarks,
          waterfalls,
          sea,
          town,
          lights,
          walls: cameraWallsOf(zoneScene, heightAt),
          screen: ridgeScreenOf(width, depth, heights.fieldAt),
          townGroup,
          townBox: townBoxOf(sectors),
        };
        applyAssetQuality();
        // The fill of blocked slopes needs the collision grid: the build module has it (same chunk the app's
        // steering loads); a grid handed in by the world view wins.
        const mapId = zoneScene.id;
        loadMapCollision(mapId).then(
          (grid) => {
            if (grid && !collision && map?.id === mapId) {
              collision = grid;
              map.scatter.setCollision(grid);
            }
          },
          () => {},
        );
      }
      showPlaceholder(map === null);
    },
    heightAt(x, z) {
      return map ? map.heightAt(x, z) : 0;
    },
    landAt(x, z) {
      return map ? terrainHeightAt(map.heights, x, z) : 0;
    },
    wallsOnRay(x, z, dirX, dirZ, reach, visit) {
      if (map) visitWalls(map.walls, x, z, dirX, dirZ, reach, visit);
    },
    heights() {
      return map?.heights ?? null;
    },
    setCollisionGrid(grid) {
      if (!grid) return;
      collision = grid;
      map?.scatter.setCollision(grid);
    },
    pendingWork() {
      if (!map) return 0;
      let pending = map.terrain.pendingTiles() + map.scatter.pending();
      for (const part of map.town) pending += part.pendingWork();
      return pending;
    },
    get settled() {
      return settled;
    },
    loadingNear(x, z, radius) {
      if (!map) return 0;
      return (
        (map.terrain.loadingTextures() ? 1 : 0) +
        map.scatter.loadingKinds() +
        map.props.loadingNear(x, z, radius)
      );
    },
    setDiscoveredWaystones(points) {
      discovered = points;
      map?.landmarks.setDiscovered(points);
    },
    setDiscoveredWaystoneIds(ids) {
      discovered = guideWaystonesOf(guide)
        .filter((entry) => ids.has(entry.id))
        .map((entry) => ({ x: entry.x, z: entry.z }));
      map?.landmarks.setDiscovered(discovered);
    },
    setBeacon(lit) {
      beaconLit = lit;
      map?.landmarks.setBeacon(lit);
    },
    callStones() {
      map?.landmarks.callStones();
    },
    playWaystoneAwakening(waystoneId) {
      const stone = guideWaystonesOf(guide).find((entry) => entry.id === waystoneId);
      if (!stone) return;
      map?.landmarks.awaken(stone.x, stone.z);
      // M6.2 (W4): the burst of the atmosphere (beam, ring, sparks; blooms on `high`).
      atmosphere.playAwakening(
        stone.x,
        map ? terrainHeightAt(map.heights, stone.x, stone.z) : 0,
        stone.z,
      );
    },
    focus,
    updateView(camera, target, others, dtS, worldMs) {
      atmosphere.update(camera, target, performance.now(), worldMs);
      if (map) {
        // M6.2: lazy terrain tiles and vegetation sectors around the focus (≤ 1 job each per frame).
        // M4.15: behind the loading screen or the travel veil as many as fit into the budget.
        const startMs = performance.now();
        let worked: boolean;
        do {
          const tile = map.terrain.update(target.x, target.z);
          // Round 2: vegetation detail follows a point a quarter of the way from the camera to the
          // focus (vista shots keep GLB trees in their foreground; in play both are close).
          const sector = map.scatter.update(
            camera.x + (target.x - camera.x) * SCATTER_LOD_PULL,
            camera.z + (target.z - camera.z) * SCATTER_LOD_PULL,
            camera.x,
            camera.z,
            target.x,
            target.z,
          );
          worked = tile || sector;
        } while (
          worked &&
          worldCover() === 'build' &&
          performance.now() - startMs < COVERED_BUILD_BUDGET_MS
        );
        map.scatter.lookThrough(camera, target, others, dtS);
        Object.assign(eye, { x: camera.x, y: camera.y, z: camera.z });
        map.townGroup.visible = !(map.townBox && behindRidge(map.townBox));
        map.water.update(behindRidge);
        map.landmarks.update(camera);
        map.waterfalls.update(camera);
        map.sea?.update(camera);
        map.signposts.update(camera);
      }
      // Glowing prop parts (runes, windows, fires) follow the night, the clock and the air (R2.3).
      const { uFires, uNightLights, uTime } = atmosphere.uniforms;
      syncPropAtmosphere(uNightLights.value, uTime.value, uFires.value);
      map?.cover?.update(target);
      map?.props.updateView(camera, target);
      if (map) for (const part of map.town) part.updateView(camera, target);
    },
    setQuality(next) {
      quality = next;
      applyAssetQuality();
      atmosphere.setQuality(quality);
    },
  };
}
