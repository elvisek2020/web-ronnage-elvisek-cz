/**
 * M6.2 photo mode (docs/milestones/M6.2.md §11.10, §17; URL contract in ./photo-params.ts).
 *
 * `?debug=photo&view=<name>` boots straight into the world scene of `zone.greenhollow` - no login,
 * no server, no network besides the build's own chunks and assets - with a free camera, a fixed
 * time of day and weather, an optional character figure and an optional atlas overlay, the HUD
 * hidden. When the view is complete it publishes `globalThis.__ronnagePhoto` (`ready`, draw
 * statistics, fps) for the capture script of the polish loop. Works in dev and production builds.
 */
import { DefaultLoadingManager, MathUtils, Mesh, RingGeometry, Vector3 } from 'three';
import type { Translate } from '../../i18n/translator';
import { openGullies } from '@ronnage/shared';
import { bakedTideGuide } from '../../tide/tide-now';
import { createWorldAtlas } from '../../ui/atlas';
import { bakedNpcGuide, npcsOfZone } from '../../npc/npc-guide';
import { WalkerStore, walksOf } from '../../npc/walkers';
import { bakedWorldGuide, zoneGuideOf } from '../../world-guide';
import type { StepNow } from '../../events/step-now';
import type { PlayerSnapshot } from '../../net';
import type { OpenQuestObject } from '../../quests/contracts';
import { setSharedTextureMaxPx } from '../assets/asset-registry';
import { renderCatalog } from '../assets/catalog';
import { EventFires } from '../event-fires';
import { CameraRig, yawOfLookHeading } from '../camera-rig';
import { setFreeGround } from '../figures/free-ground';
import { MobFigures } from '../mobs';
import { NpcFigures } from '../npcs';
import { bakedItemCatalog } from '../../inventory/item-catalog';
import { PlayerFigures } from '../players';
import { QuestObjects } from '../quest-objects';
import type { RenderQuality } from '../render-quality';
import { startRenderer } from '../renderer';
import { Townsfolk } from '../townsfolk';
import { createWorldScene } from '../world-scene';
import { loadMapCollision } from '../zone-collision';
import { loadZoneScene } from '../zone-scenes';
import { assignCrowdLod, crowdOf, CrowdWalk, rowOfFoes } from './photo-crowd';
import type { PhotoParams, PhotoReadiness } from './photo-params';
import { photoShoals } from './photo-shoals';
import { photoDream } from './photo-dream';
import { photoSummit } from './photo-summit';
import { photoTrial } from './photo-trial';
import { photoTide } from './photo-tide';
import { applyPose, checkedPose, type PhotoPose } from './photo-drive';
import { FpsWindow, PhotoReadinessTracker } from './photo-readiness';

/** The zone photo mode shows (the only zone of M6.2). */
/** P1: so long the ring of a picture stands still, half full (ms). */
const HALF_CARRY_MS = 1e9;

export const PHOTO_ZONE_ID = 'zone.greenhollow';
/** `freeze=1`: animation time pinned to this (s) for repeatable shots. */
export const PHOTO_FROZEN_TIME_S = 100;
/** Walking and running speeds of the optional figure (m/s, as the game's defaults). */
const FIGURE_SPEED: Readonly<Record<'walk' | 'run', number>> = { walk: 5, run: 9 };
/** Fixed frame step of the figure under `freeze=1` (deterministic pose per frame). */
const FROZEN_FIGURE_DT_S = 1 / 60;
const FIGURE_ID = 1;
/** The animation rate and the shadows of a crowd are shared out as often as in the game (s). */
const LOD_INTERVAL_S = 0.25;
/** The air of an aftermath lies this far around the point the camera looks at (m). */
const PHOTO_AIR_M = 60;

export interface PhotoModeOptions {
  readonly container: HTMLElement;
  /** The HUD root: hidden unless `hud=1`; the atlas and the stats overlay mount here. */
  readonly hudRoot: HTMLElement;
  readonly params: PhotoParams;
  readonly quality: RenderQuality;
  readonly t: Translate;
}

/** Counts three's loader activity (GLB, textures) so readiness waits for pending assets. */
function trackLoads(): { pending: () => number } {
  let pending = 0;
  const manager = DefaultLoadingManager;
  const start = manager.itemStart.bind(manager);
  const end = manager.itemEnd.bind(manager);
  const error = manager.itemError.bind(manager);
  manager.itemStart = (url: string) => {
    pending++;
    start(url);
  };
  manager.itemEnd = (url: string) => {
    pending = Math.max(0, pending - 1);
    end(url);
  };
  manager.itemError = (url: string) => {
    // itemError is followed by itemEnd in three's loaders; count only the end.
    error(url);
  };
  return { pending: () => pending };
}

function publish(state: PhotoReadiness): void {
  globalThis.__ronnagePhoto = { ...state };
}

/** M6: `npc=` without a camera of its own: the person from the front at the usual game distance. */
function withPerson(params: PhotoParams): PhotoParams {
  const person = npcsOfZone(bakedNpcGuide(), PHOTO_ZONE_ID).find(({ id }) => id === params.npc);
  if (!person) return params;
  const given = new URLSearchParams(location.search);
  return {
    ...params,
    x: given.has('x') ? params.x : person.x,
    z: given.has('z') ? params.z : person.z,
    h: given.has('h') ? params.h : 1,
    look: given.has('look') ? params.look : MathUtils.radToDeg(person.heading) + 180,
    tilt: given.has('tilt') ? params.tilt : 20,
    dist: given.has('dist') ? params.dist : 9,
  };
}

/** M6.1: `quest=`: one quest object, all its points open; null for an unknown one. */
async function questObjectOf(id: string): Promise<OpenQuestObject | null> {
  const { default: catalog } = await import('virtual:ronnage-quests');
  const object = catalog?.objects.find((entry) => entry.id === id);
  if (!object) return null;
  return {
    questId: 'quest.photo',
    objectiveId: 'a',
    objectId: id,
    model: object.model,
    label: id,
    points: object.points.map((point, index) => ({ ...point, index })),
  };
}

/** M6.1: the camera of `quest=`: the point from the south-west, a little closer than in the game. */
function withQuestPoint(params: PhotoParams, object: OpenQuestObject | null): PhotoParams {
  const point = object?.points[params.quest?.point ?? 0];
  if (!point) return params;
  const given = new URLSearchParams(location.search);
  const own = (name: string, value: number, usual: number) => (given.has(name) ? value : usual);
  return {
    ...params,
    x: own('x', params.x, point.x),
    z: own('z', params.z, point.z),
    h: own('h', params.h, 0.8),
    look: own('look', params.look, 225),
    tilt: own('tilt', params.tilt, 32),
    dist: own('dist', params.dist, 11),
  };
}

/** R2.3: a step with these fires, for nobody to put out. */
function pretendedStep(points: PhotoParams['fires'], relit: boolean): StepNow {
  const place = { x: 0, z: 0, radius: 1 };
  return {
    chain: {
      id: 'event.photo',
      nameKey: '',
      zone: PHOTO_ZONE_ID,
      minLevel: 1,
      steps: [],
      aftermaths: [],
    },
    step: { id: 'photo', kind: 'douse', nameKey: '', place, ...(relit ? { lights: true } : {}) },
    running: true,
    open: true,
    mine: true,
    fires: points.map((point, index) => ({ ...point, index })),
  };
}

/** Starts photo mode. Throws when WebGL is unavailable. */
export async function startPhotoMode(options: PhotoModeOptions): Promise<void> {
  const { container, hudRoot, quality, t } = options;
  const quest = options.params.quest
    ? await questObjectOf(options.params.quest.objectId).catch(() => null)
    : null;
  const params = withQuestPoint(withPerson(options.params), quest);
  const state: PhotoReadiness = {
    ready: false,
    view: params.view,
    frame: 0,
    calls: 0,
    triangles: 0,
    fps: 0,
    resolutionScale: 1,
  };
  publish(state);
  const loads = trackLoads();
  hudRoot.hidden = !params.hud;
  document.documentElement.dataset.photo = params.view;

  setSharedTextureMaxPx(quality.textureMaxPx);
  const world = createWorldScene((key) => t(key));
  world.setQuality(quality);
  const atmosphere = world.atmosphere;
  // Dev only: the scene for console experiments (hide objects by name, inspect materials).
  if ((import.meta.env as { DEV?: boolean } | undefined)?.DEV) {
    (globalThis as { __ronnagePhotoScene?: unknown }).__ronnagePhotoScene = world.scene;
  }
  atmosphere.setTimeOverride(params.time);
  atmosphere.setWeatherOverride(params.weather);
  if (params.freeze) atmosphere.setAnimationTime(PHOTO_FROZEN_TIME_S);

  // Free camera: look-at point, heading of the view, tilt and distance from the URL.
  const rig = new CameraRig({
    yaw: yawOfLookHeading(params.look),
    pitch: MathUtils.degToRad(params.tilt),
    minPitch: MathUtils.degToRad(2),
    maxPitch: MathUtils.degToRad(90),
    minDistance: 1,
    maxDistance: 900,
    distance: params.dist,
    yawPerPixel: 0,
    yawPerSecond: 0,
    pitchPerPixel: 0,
    pitchPerSecond: 0,
  });
  rig.setGround((x, z) => world.landAt(x, z));
  // M4.14: as in the game, but only around a figure (the landscape presets keep their framing).
  if (params.figure !== 'none') rig.setWalls(world.wallsOnRay);
  const lookAt = new Vector3(params.x, 0, params.z);
  /** Set by a tool that moves the camera itself (`photo-drive.ts`). */
  let driven: PhotoPose | null = null;
  const placeTarget = () => {
    if (driven) {
      applyPose(rig, driven);
      return;
    }
    lookAt.y = world.heightAt(lookAt.x, lookAt.z) + params.h;
    rig.target.copy(lookAt);
  };
  placeTarget();

  // Optional character figure (the game's own player figure code, models per quality).
  const catalog = renderCatalog();
  const classIds = catalog ? Object.keys(catalog.classes) : [];
  const { person } = params;
  const classId =
    person.classId !== null && classIds.includes(person.classId)
      ? person.classId
      : (classIds[0] ?? 'class.warrior');
  const items = bakedItemCatalog();
  const crowd =
    params.crowd > 0 && items && catalog ? crowdOf(params.crowd, items, catalog, params) : [];
  const figures =
    params.figure === 'none'
      ? null
      : new PlayerFigures(world.scene, (id) => catalog?.classes[id]?.color ?? '#c8a060', t, {
          models: quality.models,
        });
  const heading = ((params.look + params.turn) * Math.PI) / 180;
  const dirX = Math.sin(heading);
  const dirZ = Math.cos(heading);
  const moving = params.figure === 'walk' || params.figure === 'run';
  const speed = params.figure === 'run' ? FIGURE_SPEED.run : FIGURE_SPEED.walk;
  // Beside a quest object, not on it.
  const beside = quest ? 1.7 : 0;
  const figure = { x: params.x - dirZ * beside, z: params.z + dirX * beside };
  const snapshot = (): PlayerSnapshot => ({
    id: FIGURE_ID,
    name: '',
    classId,
    x: figure.x,
    z: figure.z,
    heading,
    moving,
    level: 1,
    hpPct: 100,
    dead: false,
    sitting: params.figure === 'sit',
    ...(params.ride ? { ride: true as const } : {}),
    appearance: person.appearance,
    weapon: person.weapon,
    offhand: person.offhand,
    casting: '',
    castMs: 0,
    targetId: 0,
    ...(person.worn === null ? {} : { worn: person.worn }),
    ...(person.buckles === undefined ? {} : { buckles: person.buckles }),
  });
  if (figures) {
    figures.upsert(snapshot(), performance.now());
    figures.setSelf(FIGURE_ID);
    // A clean picture: no own-character ground ring (the only ring decal of a player figure).
    world.scene.traverse((object) => {
      if (object instanceof Mesh && (object as Mesh).geometry instanceof RingGeometry) {
        object.visible = false;
      }
    });
  }

  // R2.2: creatures that are people, side by side.
  const summit =
    params.summit &&
    photoSummit(
      params.summit,
      PHOTO_ZONE_ID,
      params.figure === 'none' ? null : figure,
      { scene: world.scene, t, container, quality: () => quality },
      t,
    );
  // V1: what a dream leaves on the ground.
  const dream =
    params.dream &&
    photoDream(
      params.dream,
      { x: params.x, z: params.z },
      { scene: world.scene, t, container, quality: () => quality },
      t,
    );
  // HN, PV1: Nikdo, the stag, their lamps and halberds.
  const trial =
    params.trial &&
    photoTrial(
      params.trial,
      { x: params.x, z: params.z },
      { scene: world.scene, t, container, quality: () => quality },
      t,
    );
  const held = [...(summit?.foes ?? []), ...(dream?.foes ?? []), ...(trial?.foes ?? [])];
  const foes =
    params.foes.length > 0 || held.length > 0
      ? new MobFigures(world.scene, t, { models: quality.models })
      : null;
  for (const foe of rowOfFoes(params.foes, params, MathUtils.degToRad(params.look)))
    foes?.upsert(foe, performance.now());
  // R2.4: whoever goes out was there first.
  for (const foe of held) foes?.upsert(foe, performance.now());

  // P1: the sea over the shoals belongs to the land, so it is on every picture.
  const sea = { ...params.tide };
  const tide = photoTide(sea, PHOTO_ZONE_ID, {
    ...{ scene: world.scene, t, container },
    quality: () => quality,
  });
  if (params.load) tide?.loadBoat({ x: params.x, z: params.z, radius: 20 });
  const shoals =
    params.shoals &&
    photoShoals(params.shoals, PHOTO_ZONE_ID, {
      ...{ scene: world.scene, t, container },
      quality: () => quality,
    });
  const walk = new CrowdWalk(crowd, params, moving ? speed : 0, params.figure === 'sit');
  let lodInS = 0;

  // M6: the people of the zone, as in the game (without plates, the picture stays clean).
  const people = params.people
    ? new NpcFigures(world.scene, t, { quality, promptRangeM: 0 })
    : null;
  people?.setPeople(npcsOfZone(bakedNpcGuide(), PHOTO_ZONE_ID));
  // M6.5: who walks is where the hour of the picture (`time`) puts it and sets off once the picture is ready; the camera stays with `npc`.
  const walks = walksOf(bakedNpcGuide());
  let walkMs = params.time * (walks[0]?.[1].plan.cycle_ms ?? 0);
  const walkers = new WalkerStore(walks, () => walkMs);
  people?.setWalkers(walkers);
  const cameraIsFree = new URLSearchParams(location.search).has('x');
  const folk = params.people ? new Townsfolk(world.scene, { quality }) : null;
  if (people && params.npc && params.talk) people.setTalking(params.npc, true);

  // M6.1: a quest object as the character that needs it sees it.
  const questObjects = quest
    ? new QuestObjects(world.scene, { models: quality.models, reducedMotion: false })
    : null;
  if (quest) questObjects?.setObjects([quest]);

  // R2.3: fires of an event that burn since long ago, and the air of an aftermath.
  const fires =
    params.fires.length > 0
      ? new EventFires(
          { scene: world.scene, t, container, quality: () => quality },
          { label: '', lampLabel: '', atHand: () => null, busy: () => false, calm: false },
        )
      : null;
  fires?.setStep(pretendedStep(params.fires, params.relit), true);
  if (params.air) {
    atmosphere.setAir(
      [{ look: params.air, places: [{ x: params.x, z: params.z, radius: PHOTO_AIR_M }] }],
      true,
    );
  }

  let sceneReady = false;
  const readiness = new PhotoReadinessTracker();
  const fps = new FpsWindow();
  const cameraPosition = new Vector3();
  let statsOverlay: HTMLPreElement | null = null;
  if (params.hud) {
    statsOverlay = document.createElement('pre');
    statsOverlay.className = 'photo-stats';
    Object.assign(statsOverlay.style, {
      position: 'fixed',
      left: '8px',
      top: '8px',
      margin: '0',
      padding: '6px 8px',
      font: '12px/1.35 monospace',
      color: '#e8f0e0',
      background: 'rgba(0, 0, 0, 0.55)',
      zIndex: '50',
      pointerEvents: 'none',
    });
    document.body.append(statsOverlay);
  }

  // Labels (nameplates, signposts) stay hidden: a clean picture.
  const view = startRenderer(
    container,
    world.scene,
    rig,
    (dtRealS) => {
      const dtS = params.freeze ? FROZEN_FIGURE_DT_S : dtRealS;
      if (figures) {
        if (moving && !params.hold) {
          figure.x += dirX * speed * dtS;
          figure.z += dirZ * speed * dtS;
        }
        const now = performance.now();
        for (const player of walk.step(now)) figures.upsert(player, now);
        const onSpot = moving && params.hold;
        if (onSpot) {
          // Half a step back and half a step forth: the stride plays at walking speed, the figure
          // ends every frame on the same spot.
          const half = (speed * dtS) / 2;
          const back = { x: figure.x - dirX * half, z: figure.z - dirZ * half };
          figures.update(dtS / 2, now, { ...back, heading, moving }, (x, z) =>
            world.heightAt(x, z),
          );
        }
        figures.update(
          onSpot ? dtS / 2 : dtS,
          now,
          { x: figure.x, z: figure.z, heading, moving },
          (x, z) => world.heightAt(x, z),
        );
        // The camera follows the walking figure.
        if (moving) lookAt.set(figure.x, 0, figure.z);
      }
      foes?.update(
        dtS,
        (trial ?? dream ?? summit)?.foeTime(performance.now()) ?? performance.now(),
        (x, z) => world.heightAt(x, z),
        null,
      );
      if (state.ready) walkMs += dtS * 1000;
      const walker = cameraIsFree || !params.npc ? null : walkers.placeOf(params.npc);
      if (walker) lookAt.set(walker.x, 0, walker.z);
      placeTarget();
      lodInS -= dtRealS;
      if (figures && crowd.length > 0 && lodInS <= 0) {
        lodInS = LOD_INTERVAL_S;
        assignCrowdLod(figures, view.camera, lookAt, quality);
      }
      people?.update(dtS, performance.now(), (x, z) => world.heightAt(x, z), lookAt, null);
      people?.assignLod(lookAt, () => true, quality.shadows);
      questObjects?.update(
        dtS,
        performance.now(),
        (x, z) => world.heightAt(x, z),
        sceneReady ? lookAt : null,
        () => null,
      );
      const nowMs = performance.now();
      const heightAt = (x: number, z: number) => world.heightAt(x, z);
      if (sceneReady)
        summit?.update({ dtS, nowMs, heightAt, self: null, focus: lookAt, keyText: () => null });
      if (sceneReady)
        dream?.update({ dtS, nowMs, heightAt, self: null, focus: lookAt, keyText: () => null });
      if (sceneReady)
        trial?.update({ dtS, nowMs, heightAt, self: null, focus: lookAt, keyText: () => null });
      if (sceneReady)
        tide?.update({
          ...{ dtS, nowMs, heightAt, focus: lookAt, keyText: () => null },
          self: params.carry === null ? null : lookAt,
        });
      if (sceneReady)
        shoals?.update({ dtS, nowMs, heightAt, self: null, focus: lookAt, keyText: () => null });
      if (sceneReady)
        fires?.update({ dtS, nowMs, heightAt, self: null, focus: lookAt, keyText: () => null });
      folk?.update(
        dtS,
        performance.now(),
        (x, z) => world.heightAt(x, z),
        lookAt,
        null,
        rig.position(cameraPosition),
      );
      folk?.assignLod(lookAt, () => true, quality.shadows);
      const focus = driven?.focus ?? rig.target;
      world.focus(focus.x, focus.z);
      world.updateView(rig.position(cameraPosition), rig.target);
    },
    quality,
    undefined,
    false,
  );
  if ((import.meta.env as { DEV?: boolean } | undefined)?.DEV) {
    (globalThis as { __ronnagePhotoDebug?: unknown }).__ronnagePhotoDebug = {
      world,
      view,
      quality,
      questObjects,
      rig,
      // M6.5: people that come and go while somebody measures the frames and the memory.
      figures,
      foes,
      people,
    };
  }
  globalThis.__ronnagePhotoFullRes = () => view.setDynamicResolution(false);
  globalThis.__ronnagePhotoDrive = {
    pose(pose) {
      driven = checkedPose(pose);
      if (pose.time !== null) atmosphere.setTimeOverride(pose.time);
      if (pose.tide !== null) sea.share = pose.tide;
      if (view.camera.fov === pose.fov) return;
      view.camera.fov = pose.fov;
      view.camera.updateProjectionMatrix();
    },
    landAt: (x, z) => world.landAt(x, z),
    beacon: (lit) => world.setBeacon(lit),
    awake: (ids) => world.setDiscoveredWaystoneIds(new Set(ids)),
    awaken: (id) => world.playWaystoneAwakening(id),
    pending: () => loads.pending() + world.pendingWork(),
  };
  if (params.fixedRes) view.setDynamicResolution(false);
  view.camera.fov = params.fov;
  view.camera.updateProjectionMatrix();
  const labels = container.querySelector<HTMLElement>('.labels');
  if (labels) labels.style.display = params.hud ? '' : 'none';

  const zoneScene = await loadZoneScene(PHOTO_ZONE_ID).catch(() => null);
  // The rock relief needs the map's collision grid (walkable ground keeps its exact height).
  const zoneCollision = zoneScene ? await loadMapCollision(zoneScene.id).catch(() => null) : null;
  // The world scene hands the zone's biome grid to the atmosphere itself (region moods).
  world.setZoneScene(zoneScene, zoneCollision);
  fires?.setScene();
  for (const layer of [
    ...(summit?.layers ?? []),
    ...(dream?.layers ?? []),
    ...(trial?.layers ?? []),
  ])
    layer.setScene?.(zoneScene, zoneCollision);
  tide?.setScene(zoneScene);
  // P1: a ring that stays half full.
  if (params.carry !== null)
    tide?.carry(
      { dir: params.carry, remainingMs: 2 * HALF_CARRY_MS },
      () => t('ui.tide.carry'),
      performance.now() - HALF_CARRY_MS,
    );
  setFreeGround(zoneCollision);
  folk?.setProps(zoneScene?.props ?? []);
  people?.setCollisionGrid(zoneCollision);
  world.placeZone({
    width: zoneScene?.width_m ?? 256,
    depth: zoneScene?.depth_m ?? 256,
    spawnX: params.x,
    spawnZ: params.z,
  });

  if (params.awaken !== null) {
    atmosphere.playAwakening(params.x, world.heightAt(params.x, params.z), params.z, params.awaken);
  }

  if (params.ui === 'atlas' && zoneScene) {
    // A broken atlas must not block the shot of the scene behind it.
    try {
      const guide = zoneGuideOf(bakedWorldGuide(), PHOTO_ZONE_ID);
      const atlas = createWorldAtlas({
        zoneId: PHOTO_ZONE_ID,
        scene: zoneScene,
        guide,
        t,
        fog: null,
        zoneNameKey: `${PHOTO_ZONE_ID}.name`,
        conBands: bakedWorldGuide()?.conBands ?? null,
        gullies: openGullies(bakedTideGuide()?.zones[PHOTO_ZONE_ID]?.gullies ?? []),
      });
      atlas.setPortals(
        (guide.portals ?? []).map(({ arrive, boat, id, nameKey, x, z }) => ({
          ...{ id, label: t(nameKey), x, z },
          ...(boat && { boatTo: arrive }),
        })),
      );
      if (params.discover === 'all') {
        const stones = new Set((guide.waystones ?? []).map((stone) => stone.id));
        const landmarks = new Set(
          guide.areas
            .filter((area) => area.kind === 'landmark' || area.discover || area.vista)
            .map((area) => area.id),
        );
        atlas.setDiscoveries(stones, landmarks);
      } else {
        atlas.setDiscoveries(new Set(), new Set());
      }
      hudRoot.hidden = false;
      // The game's fullscreen overlay frame (ui/styles/nav.css), as when the map opens in play.
      const overlay = document.createElement('div');
      overlay.className = 'overlay overlay--fullscreen';
      const scrim = document.createElement('div');
      scrim.className = 'overlay__scrim';
      const dialog = document.createElement('div');
      dialog.className = 'overlay__dialog';
      dialog.append(atlas.element);
      overlay.append(scrim, dialog);
      hudRoot.append(overlay);
      atlas.open();
    } catch (error) {
      document.documentElement.dataset.photoError = `atlas: ${String(error)}`;
    }
  }

  sceneReady = true;

  // Readiness and stats once per animation frame (after the renderer's frame).
  let last = performance.now();
  let worldPaused = false;
  const watch = () => {
    const now = performance.now();
    const dtS = (now - last) / 1000;
    last = now;
    fps.push(dtS);
    state.frame++;
    state.calls = view.info.render.calls;
    state.triangles = view.info.render.triangles;
    state.fps = fps.fps;
    state.resolutionScale = view.resolutionScale;
    const ready = readiness.frame({
      sceneReady,
      pendingLoads:
        loads.pending() +
        (quality.models ? (figures?.waiting ?? 0) + (foes?.waiting ?? 0) : 0) +
        (people?.loadingNear(params.x, params.z, 60) ?? 0) +
        (folk?.loadingNear(params.x, params.z, 60) ?? 0),
      // A figure that walks away keeps opening new terrain: only a standing view waits for it.
      pendingWork: moving && !params.hold ? 0 : world.pendingWork(),
      calls: state.calls,
      triangles: state.triangles,
      dtS,
    });
    if (ready && !state.ready) {
      state.ready = true;
      // A timed-out view is still published (the capture script sees the flag on <html>).
      if (readiness.timedOut) document.documentElement.dataset.photoTimedOut = '1';
    }
    // Round 3: in the game the world behind the opaque atlas draws at most 5 fps
    // (`world-occlusion.ts`); once the shot is ready the photo mode stops it and the stats count
    // the atlas only (the budgets apply to the world views).
    if (params.ui === 'atlas' && state.ready && !worldPaused) {
      worldPaused = true;
      view.setPaused(true);
    }
    if (worldPaused) {
      state.calls = 0;
      state.triangles = 0;
    }
    publish(state);
    if (statsOverlay) {
      const a = atmosphere.state();
      statsOverlay.textContent = [
        `view ${state.view}  ready ${state.ready ? 'yes' : 'no'}  frame ${state.frame}`,
        `calls ${state.calls}  tris ${state.triangles}  fps ${state.fps}`,
        `post ${view.postMode}  time ${a.timeOfDay.toFixed(3)}  ${a.weather}  ${a.biome}`,
        `exposure ${a.exposure.toFixed(2)}  pending ${loads.pending()}+${world.pendingWork()}`,
      ].join('\n');
    }
    requestAnimationFrame(watch);
  };
  requestAnimationFrame(watch);
}
