import type { EnvironmentVisuals, WorldVisuals, ZoneScene } from '@ronnage/content-schema';
import {
  AmbientLight,
  BoxGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  DodecahedronGeometry,
  Fog,
  Group,
  HemisphereLight,
  Mesh,
  MeshLambertMaterial,
  PlaneGeometry,
  RepeatWrapping,
  Scene,
  type BufferGeometry,
  type Material,
  type Object3D,
  type Texture,
  Vector3,
} from 'three';
import { sharedAssetRegistry, type AssetRegistry } from './assets/asset-registry';
import { renderCatalog } from './assets/catalog';
import {
  SHADOW_DEPTH_MARGIN_M,
  SUN_DISTANCE_M,
  defaultEnvironment,
  shadowRadiusOf,
  snapShadowCenter,
  sunDirection,
} from './lighting';
import { createSkyDome, type SkyDome } from './sky';
import { buildSignposts, type LabelText, type Signposts } from './signposts';
import { DEFAULT_RENDER_QUALITY, type RenderQuality } from './render-quality';
import { buildTerrain, type Terrain } from './terrain';
import { coverContext, createGroundCover, type GroundCoverLayer } from './world/ground-cover';
import { createPropLayer, type PropLayer } from './world/prop-layer';

const SKY = 0x9cc3d9;
/** Meadow beyond the zone edge so the horizon never shows the void (fog hides the rim). */
const OUTER_GROUND_RADIUS = 160;
const PREVIEW_GROUND_SIZE = 240;
/** Offset of the sun from the point it lights (shadow camera follows the camera target). */
const SUN_OFFSET = { x: 20, y: 35, z: 12 } as const;
/** Half extent of the sun's shadow frustum around the focus (m). */
const SHADOW_EXTENT = 45;
/** The outer meadow sinks below the stream bed once a zone map is drawn on top of it. */
const OUTER_GROUND_Y_PLACEHOLDER = -0.05;
const OUTER_GROUND_Y_UNDER_MAP = -0.7;

/** Textured outer meadow: a little darker than the zone grass, so the zone edge still reads. */
const OUTER_TEXTURED_COLOR = 0xc4ccb4;
/** Sky dome radius as a share of the camera's far plane (it must stay inside the frustum). */
const SKY_RADIUS_SHARE = 0.9;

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
  width: number;
  depth: number;
  spawnX: number;
  spawnZ: number;
}

export interface WorldScene {
  readonly scene: Scene;
  /** Places the decorative scenery at the spawn point and sizes the ground to the zone. */
  placeZone(zone: ZoneLayout): void;
  /**
   * Draws the zone map (terrain, props and signposts) instead of the placeholder ground and scenery; null
   * goes back to the placeholder (zones without a map).
   */
  setZoneScene(scene: ZoneScene | null): void;
  /** Ground height at a world point (cosmetic terrain height; 0 on the placeholder). */
  heightAt(x: number, z: number): number;
  /** Keeps the sun's shadow frustum around the point the camera looks at. */
  focus(x: number, z: number): void;
  /**
   * M4.3.1 (docs/milestones/M4.3.1.md §4.5): once per frame after `focus`, with the camera
   * position and the point the camera follows (own character, else the zone's home point). The
   * sky dome follows the camera, ground cover cells follow the focus, props get tree LOD and roof
   * fade (`PropLayer.updateView`). Cheap; never allocates per frame.
   */
  updateView(camera: Vector3, focus: Vector3): void;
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

/**
 * Low-poly placeholder zone: meadow, path, trees, rocks, a stone circle and a few crates around
 * the spawn point. Decoration only (no gameplay meaning); before `placeZone` it sits at the origin.
 * `label` translates the signpost texts of zone maps (i18n keys).
 */
export function createWorldScene(
  label: LabelText = (key) => key,
  options: WorldSceneOptions = {},
): WorldScene {
  const assets = options.assets === undefined ? defaultWorldAssets() : options.assets;
  const environment =
    options.environment === undefined ? defaultEnvironment() : options.environment;
  let quality: RenderQuality = DEFAULT_RENDER_QUALITY;
  const scene = new Scene();
  const horizon = environment ? environment.sky.horizon : SKY;
  scene.background = new Color(horizon);
  const fog = new Fog(environment ? environment.fog.color : SKY, 55, 150);
  scene.fog = fog;

  // Lights: the environment's (M4.3.1) or the fixed M4.3 rig.
  const lighting = environment?.lighting ?? null;
  const shadowExtent = lighting ? lighting.shadow.extent_m : SHADOW_EXTENT;
  const sunDir = lighting ? sunDirection(lighting) : null;
  if (lighting) {
    const { hemisphere, ambient } = lighting;
    scene.add(new HemisphereLight(hemisphere.sky, hemisphere.ground, hemisphere.intensity));
    if (ambient.intensity > 0) scene.add(new AmbientLight(ambient.color, ambient.intensity));
  } else {
    scene.add(new HemisphereLight(0xdfefff, 0x4a5a33, 1.2));
    scene.add(new AmbientLight(0xffffff, 0.25));
  }
  const sun = lighting
    ? new DirectionalLight(lighting.sun.color, lighting.sun.intensity)
    : new DirectionalLight(0xfff1d6, 2.2);
  sun.position.set(20, 35, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, {
    left: -shadowExtent,
    right: shadowExtent,
    top: shadowExtent,
    bottom: -shadowExtent,
    far: 120,
  });
  if (lighting) {
    sun.shadow.bias = lighting.shadow.bias;
    sun.shadow.normalBias = lighting.shadow.normal_bias;
    sun.shadow.radius = shadowRadiusOf(lighting, DEFAULT_RENDER_QUALITY.shadowSoftness);
    // Tight depth range around the focus: better depth precision, less acne.
    sun.shadow.camera.near = Math.max(SUN_DISTANCE_M - shadowExtent - SHADOW_DEPTH_MARGIN_M, 0.5);
    sun.shadow.camera.far = SUN_DISTANCE_M + shadowExtent + SHADOW_DEPTH_MARGIN_M;
  }
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun, sun.target);

  // M4.3.1 sky dome (one draw call, drawn first); the flat horizon colour behind it otherwise.
  const sky: SkyDome | null = environment
    ? createSkyDome(environment.sky, environment.lighting)
    : null;
  if (sky) scene.add(sky.mesh);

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

  const shadowCenter = new Vector3();
  const focus = (x: number, z: number) => {
    if (sunDir) {
      // Texel-snapped frustum centre: shadow edges stay still while the camera glides.
      const texel = (shadowExtent * 2) / sun.shadow.mapSize.x;
      snapShadowCenter(x, z, sunDir, texel, shadowCenter);
      sun.target.position.copy(shadowCenter);
      sun.position.copy(shadowCenter).addScaledVector(sunDir, SUN_DISTANCE_M);
    } else {
      sun.target.position.set(x, 0, z);
      sun.position.set(x + SUN_OFFSET.x, SUN_OFFSET.y, z + SUN_OFFSET.z);
    }
    outerGround.position.x = x;
    outerGround.position.z = z;
    placeOuterTexture();
  };
  focus(0, 0);

  let zoneHasArea = true;
  let map: {
    id: string;
    terrain: Terrain;
    props: PropLayer;
    signposts: Signposts;
    cover: GroundCoverLayer | null;
  } | null = null;
  /** Applies the M4.3 quality fields to the map and starts the asset loads they need. */
  const applyAssetQuality = () => {
    if (assets && quality.terrain === 'textured') loadOuter(assets);
    applyOuter();
    if (!map) return;
    if (assets && usesWorldAssets(quality)) assets.registry.prefetch('world');
    map.terrain.setQuality(quality);
    map.props.setQuality(quality);
    map.cover?.setQuality(quality);
  };
  const showPlaceholder = (show: boolean) => {
    scenery.visible = show;
    zoneGround.visible = show && zoneHasArea;
    outerGround.position.y = show ? OUTER_GROUND_Y_PLACEHOLDER : OUTER_GROUND_Y_UNDER_MAP;
  };

  return {
    scene,
    placeZone(zone) {
      scenery.position.set(zone.spawnX, 0, zone.spawnZ);
      zoneGround.scale.set(zone.width, zone.depth, 1);
      zoneGround.position.set(zone.width / 2, 0, zone.depth / 2);
      zoneHasArea = zone.width > 0 && zone.depth > 0;
      showPlaceholder(map === null);
      focus(zone.spawnX, zone.spawnZ);
    },
    setZoneScene(zoneScene) {
      if (map && zoneScene && map.id === zoneScene.id) return;
      if (map) {
        map.terrain.dispose();
        map.props.dispose();
        map.signposts.dispose();
        map.cover?.dispose();
        map = null;
      }
      if (zoneScene) {
        const terrain = buildTerrain(zoneScene, assets, environment);
        const props = createPropLayer(zoneScene, terrain.heightAt, assets);
        const signposts = buildSignposts(zoneScene, label, terrain.heightAt);
        scene.add(terrain.group, props.group, signposts.group);
        // M4.3.1 ground cover: only with an environment and shipped assets (models load lazily).
        const cover =
          environment && assets
            ? createGroundCover(
                coverContext(
                  terrain.field,
                  terrain.heightAt,
                  zoneScene.props,
                  environment.ground_cover,
                ),
                assets.registry,
              )
            : null;
        if (cover) scene.add(cover.group);
        map = { id: zoneScene.id, terrain, props, signposts, cover };
        applyAssetQuality();
      }
      showPlaceholder(map === null);
    },
    heightAt(x, z) {
      return map ? map.terrain.heightAt(x, z) : 0;
    },
    focus,
    updateView(camera, target) {
      sky?.follow(camera);
      map?.cover?.update(target);
      map?.props.updateView(camera, target);
    },
    setQuality(next) {
      quality = next;
      applyAssetQuality();
      fog.near = quality.fogNear;
      fog.far = quality.fogFar;
      if (sky) {
        sky.mesh.visible = quality.skyDome;
        sky.setRadius(quality.viewDistance * SKY_RADIUS_SHARE);
      }
      // PCF in three r187 (PCFSoft was removed): softness = the filter radius.
      if (lighting) sun.shadow.radius = shadowRadiusOf(lighting, quality.shadowSoftness);
      const size = quality.shadowMapSize;
      const shadowsChanged = sun.castShadow !== quality.shadows;
      const sizeChanged = sun.shadow.mapSize.x !== size || sun.shadow.mapSize.y !== size;
      sun.castShadow = quality.shadows;
      sun.shadow.mapSize.set(size, size);
      // A null map is recreated by the renderer at the new size; without shadows it frees memory.
      if (sizeChanged || !quality.shadows) {
        sun.shadow.map?.dispose();
        sun.shadow.map = null;
      }
      // Shadow state is compiled into the shader programs: recompile every material once.
      if (shadowsChanged) markMaterialsForUpdate(scene);
    },
  };
}

function markMaterialsForUpdate(root: Object3D): void {
  const seen = new Set<Material>();
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const material = (object as Mesh).material;
    const list = Array.isArray(material) ? material : [material];
    for (const entry of list) {
      if (seen.has(entry)) continue;
      seen.add(entry);
      entry.needsUpdate = true;
    }
  });
}
