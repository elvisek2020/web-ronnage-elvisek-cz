/**
 * M6.3 town kit (docs/milestones/M6.3.md §6.1, ADR 0053): the buildings and fortifications of
 * Kotvín. One mesh and one draw call per 48 m sector, in two versions (all details, and the far one
 * for distant sectors and `low`), plus one mesh of the whole town for everything that moves (banners,
 * flags, guild signs, hoists, mill sails).
 *
 * The geometry is built a few buildings per frame and the texture array once its images are there;
 * until both are done the town is not drawn at all (`pendingWork()` keeps the loading screen up), so
 * nobody ever sees boxes turn into houses.
 */
import {
  Group,
  Mesh,
  type BufferGeometry,
  type MeshLambertMaterial,
  type Texture,
  type Vector3,
} from 'three';
import type { RenderQuality } from '../render-quality';
import { COVERED_BUILD_BUDGET_MS, worldCover } from '../world-cover';
import { BuildingFade, fadeBoxOf } from './building-fade';
import { buildTownBuilding } from './building-kit';
import { groundLineOf } from './ground-line';
import { KitWriter, toGeometry, TOWN_LAYERS } from './kit-writer';
import { dressInStone, STONE_DRESSED } from './stone-dressing';
import { registerTownAnimation } from './town-animation';
import {
  createTownMaterial,
  createTownUniforms,
  nightProgress,
  setTownMaterialDetail,
} from './town-material';
import { planTownBuildings, type TownBuildingPlan } from './town-plan';
import {
  readPixels,
  TOWN_TEXTURE_SOURCES,
  townArrayTexture,
  townLayerBytes,
  writeTownLayer,
  type Pixels,
  type TownSources,
  type TownTextureSource,
} from './town-textures';
import {
  TOWN_SECTOR_M,
  townDetailOf,
  type CreateTownPart,
  type TownDetail,
  type TownSector,
} from './types';

/** Time per frame for building geometry and textures (ms); one job runs in any case. */
const BUILD_BUDGET_MS = 7;
/** Sectors farther than this from the camera show the far version (m). */
export const TOWN_DETAIL_M: Readonly<Record<TownDetail, number>> = {
  low: 0,
  medium: 95,
  high: 200,
};
/** Keeps a sector on the border from flipping back and forth. */
const DETAIL_HYSTERESIS_M = 10;
/** `medium` casts shadows only from sectors this near to the character (m). */
const MEDIUM_SHADOW_M = 60;
const LAYER_PX: Readonly<Record<TownDetail, number>> = { low: 0, medium: 256, high: 512 };

interface SectorMeshes {
  readonly sector: TownSector;
  near: Mesh | null;
  far: Mesh | null;
  detailed: boolean;
}

export const createTownLayer: CreateTownPart = (context) => {
  const group = new Group();
  group.name = 'town:kit';
  group.visible = false;
  const uniforms = createTownUniforms(context.fade, context.layers);
  const material = createTownMaterial({ uniforms, atmosphere: context.uniforms });
  const movingMaterial = registerTownAnimation(
    createTownMaterial({ uniforms, atmosphere: context.uniforms }),
    context.uniforms,
  );
  const plans = planTownBuildings(context.sectors);
  const grounds = new Map(
    [...plans.values()].map((plan) => [plan, groundLineOf(plan, context)] as const),
  );
  const fade = new BuildingFade(
    [...grounds].filter(([plan]) => fades(plan)).map(([plan, ground]) => fadeBoxOf(plan, ground.y)),
    uniforms.townFade.value,
  );
  const sectors: SectorMeshes[] = context.sectors
    .filter((s) => s.kit.length > 0 || s.small.some((prop) => STONE_DRESSED.has(prop.model)))
    .map((sector) => ({ sector, near: null, far: null, detailed: false }));
  const movingWriter = new KitWriter(true);
  let moving: Mesh | null = null;
  const geometries: BufferGeometry[] = [];

  let detail: TownDetail = 'low';
  let disposed = false;
  let last = 0;

  // --- geometry ------------------------------------------------------------------------------------
  const add = (writer: KitWriter, surface: MeshLambertMaterial, name: string): Mesh | null => {
    const geometry = toGeometry(writer);
    if (!geometry) return null;
    geometries.push(geometry);
    const mesh = new Mesh(geometry, surface);
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    // Trim, frames and leaves throw no shadow of their own: the shadow pass draws the solid part.
    const solid = writer.solidIndices;
    mesh.onBeforeShadow = () => geometry.setDrawRange(0, solid);
    mesh.onAfterShadow = () => geometry.setDrawRange(0, Infinity);
    group.add(mesh);
    return mesh;
  };
  const buildSector = (entry: SectorMeshes, far: boolean): void => {
    const writer = new KitWriter();
    for (const prop of entry.sector.kit) {
      const plan = plans.get(prop);
      const ground = plan && grounds.get(plan);
      if (!plan || !ground) continue;
      buildTownBuilding(
        { plan, w: writer, moving: far ? null : movingWriter, far, ...ground },
        ground,
      );
    }
    for (const prop of entry.sector.small) {
      if (STONE_DRESSED.has(prop.model)) {
        dressInStone(writer, prop, context.heightAt(prop.x, prop.z), far);
      }
    }
    const mesh = add(
      writer,
      material,
      `town:kit:${far ? 'far:' : ''}${entry.sector.sx},${entry.sector.sz}`,
    );
    if (far) entry.far = mesh;
    else entry.near = mesh;
  };
  const jobs: (() => void)[] = [
    ...sectors.flatMap((entry) => [
      () => buildSector(entry, false),
      () => buildSector(entry, true),
    ]),
    () => {
      moving = add(movingWriter, movingMaterial, 'town:kit:moving');
      if (moving) moving.receiveShadow = false;
    },
  ];
  let next = 0;

  // --- textures ------------------------------------------------------------------------------------
  let sources: TownSources | null = null;
  /** Size of the array in use and of the one being made (0 = none). */
  let layersPx = 0;
  let makingPx = 0;
  let layerJobs: (() => void)[] = [];
  let loading = false;
  let failed = context.assets === null;
  const loadSources = (): void => {
    const assets = context.assets;
    if (!assets || loading || sources || failed) return;
    loading = true;
    const entries = Object.entries(TOWN_TEXTURE_SOURCES) as [TownTextureSource, string][];
    Promise.all(entries.map(([, id]) => assets.registry.texture(id)))
      .then((textures: Texture[]) => {
        const pixels = textures.map(readPixels);
        if (pixels.some((p) => p === null)) throw new Error('unreadable town textures');
        sources = Object.fromEntries(
          entries.map(([name], i) => [name, pixels[i] as Pixels]),
        ) as unknown as TownSources;
      })
      .catch(() => {
        // Flat colours instead (the look of `low`): never a missing town.
        failed = true;
      })
      .finally(() => {
        loading = false;
        if (!disposed) applyDetail();
      });
  };
  /** Queues the texture array at `px`, one layer per job; the old one stays until it is done. */
  const makeLayers = (from: TownSources, px: number): void => {
    makingPx = px;
    const data = new Uint8Array(townLayerBytes(px));
    const anisotropy = detail === 'high' ? 8 : 4;
    layerJobs = [
      ...TOWN_LAYERS.map((name) => () => writeTownLayer(data, name, from, px)),
      () => {
        uniforms.townLayers.value?.dispose();
        uniforms.townLayers.value = townArrayTexture(data, px, anisotropy);
        layersPx = px;
        makingPx = 0;
        applyDetail();
      },
    ];
  };
  const applyDetail = (): void => {
    const wanted = LAYER_PX[detail];
    if (wanted > 0 && !sources) loadSources();
    if (wanted > 0 && sources && layersPx !== wanted && makingPx !== wanted) {
      makeLayers(sources, wanted);
    }
    const textured = uniforms.townLayers.value !== null;
    for (const m of [material, movingMaterial]) setTownMaterialDetail(m, detail, textured);
  };
  const texturesPending = (): number =>
    detail === 'low' || failed ? 0 : sources ? layerJobs.length : TOWN_LAYERS.length;

  const pendingWork = (): number => jobs.length - next + texturesPending();
  /** One more piece of work; false when there is none. */
  const work = (): boolean => {
    const job = next < jobs.length ? jobs[next++] : layerJobs.shift();
    job?.();
    return job !== undefined;
  };

  return {
    group,
    setQuality(quality: RenderQuality) {
      detail = townDetailOf(quality);
      applyDetail();
    },
    updateView(camera: Vector3, focus: Vector3) {
      const now = performance.now();
      // Behind the loading screen nobody waits for a frame, only for the town (M4.15).
      const budget = worldCover() === 'build' ? COVERED_BUILD_BUDGET_MS : BUILD_BUDGET_MS;
      while (work() && performance.now() - now < budget);
      if (!group.visible) {
        if (pendingWork() > 0) return;
        group.visible = true;
      }
      const reach = TOWN_DETAIL_M[detail];
      for (const entry of sectors) {
        const { sector, near, far } = entry;
        const distance = Math.hypot(sector.x - camera.x, sector.z - camera.z, camera.y - focus.y);
        entry.detailed = reach > 0 && distance < reach + (entry.detailed ? DETAIL_HYSTERESIS_M : 0);
        const shadow =
          detail === 'high' ||
          (detail === 'medium' &&
            Math.hypot(sector.x - focus.x, sector.z - focus.z) <
              MEDIUM_SHADOW_M + TOWN_SECTOR_M / 2);
        if (near) {
          near.visible = entry.detailed;
          near.castShadow = shadow;
        }
        if (far) {
          far.visible = !entry.detailed;
          far.castShadow = shadow;
        }
      }
      uniforms.townNight.value = nightProgress(
        context.uniforms.uSunDirection.value,
        context.uniforms.uSunColor.value,
      );
      // On `low` too (unlike the roofs of the old towns): the camera has no other way to see a lane.
      fade.update(camera, focus, last > 0 ? Math.min((now - last) / 1000, 0.1) : 0, true);
      last = now;
    },
    pendingWork,
    dispose() {
      disposed = true;
      for (const geometry of geometries) geometry.dispose();
      uniforms.townLayers.value?.dispose();
      uniforms.townLayers.value = null;
      material.dispose();
      movingMaterial.dispose();
      group.removeFromParent();
    },
  };
};

/** Quay, piers, bridge, garden walls and the waystone lie at the character's feet: they never hide anybody. */
const FLAT: ReadonlySet<string> = new Set(['quay_wall', 'dock', 'bridge', 'hedge', 'waystone']);

function fades(plan: TownBuildingPlan): boolean {
  return !FLAT.has(plan.prop.model);
}
