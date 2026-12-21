/**
 * M4.5 orientation HUD (docs/milestones/M4.5.md §7.2–7.5): compass, minimap, zone map (M) with
 * pin and explored-area fog, area banner. Client only: it draws the zone scene the build already
 * has and the entities of `state.players` / `state.mobs` (AOI), so nothing leaks.
 *
 * The app (writer W4) creates one `NavHud` per world visit, mounts `element` in the world HUD,
 * feeds it through `NavSource` (pulled at ≤ 10 Hz) and forwards the `map` / minimap zoom keys.
 * Everything inside `ui/nav/` belongs to writer W3.
 *
 * FINAL CONTRACT (designer): the interfaces below. `createNavHud` (W3, end of this file) wires
 * the pure parts – `nav-model.ts`, `compass-model.ts`, `geometry.ts`, `fog.ts`, `marks.ts`,
 * `raster-spec.ts`, `area-tracker.ts`, `nav-storage.ts` (unit-tested, they never import this
 * file) – to the DOM/canvas glue in `*-view.ts`, `draw.ts`, `raster.ts`. Module docs:
 * docs/modules/client-nav.md.
 */
import type { WorldGuide, ZoneScene } from '@ronnage/content-schema';
import type { ZoneInfo } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { primaryKeyText } from '../../input/keymap';
import type { ClientSettings, InterfaceSettings, SettingsStore } from '../../settings';
import { MINIMAP_ZOOM_RADII_M } from '../../settings/settings-schema';
import { el, type Screen } from '../dom';
import type { OverlayHandle, OverlayHost } from '../overlay';
import { createAreaBannerView } from './area-banner-view';
import { areaSubtitle } from './area-tracker';
import { bearingChanged, compassModel, type CompassMarkerInput } from './compass-model';
import { createCompassView } from './compass-view';
import { circleToWorld, clampToZone } from './geometry';
import { circleMarks, entityMarkStyle, minimapRadiusM, stepMinimapZoom } from './marks';
import { createMinimapView } from './minimap-view';
import { NavModel } from './nav-model';
import { paintRaster } from './raster';
import { minimapRasterSpec, RASTER_PX_PER_M } from './raster-spec';
import { createZoneMapView, type ZoneMapDot, type ZoneMapView } from './zone-map-view';

/** One dot on the minimap / map. Only entities the client has in its state (AOI). */
export interface NavEntity {
  id: number;
  kind: 'player' | 'mob';
  x: number;
  z: number;
  dead: boolean;
  level: number;
  /** Mobs: `MobState.aggressive`. */
  aggressive: boolean;
}

/** Pulled by the nav HUD on every redraw (≤ 10 Hz) and on demand (map open, click). */
export interface NavSource {
  /** Drawn position and facing of the own character, null before it exists. */
  selfPose(): { x: number; z: number; heading: number } | null;
  /** Own level (difficulty colour of mob dots), 1 when unknown. */
  selfLevel(): number;
  /**
   * Direction the camera looks, clockwise from north in radians (0 = north = −z, π/2 = east =
   * +x). From the rig: `wrapAngle(-rig.currentYaw)` (the camera sits at target + (sin yaw,
   * cos yaw) and looks back at the target).
   */
  cameraBearing(): number;
  /** Other visible players and mobs (not the own character). */
  entities(): Iterable<NavEntity>;
  /** Selected entity (compass target marker), null when none. */
  targetId(): number | null;
}

/** Storage used for the pin and the explored-area fog (localStorage; null = memory only). */
export type NavStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface NavHudOptions {
  t: Translate;
  /** The HUD overlay host: the zone map opens as a `fullscreen` overlay. */
  overlays: OverlayHost;
  /** `interface.*` (show compass/minimap, minimap rotate/zoom); the nav HUD writes `minimapZoom`. */
  settings: SettingsStore;
  /** `bakedWorldGuide()` (null without one: no banner, no town marker, no area labels). */
  guide: WorldGuide | null;
  source: NavSource;
  /** Minimap click: walk there (the app sends `move_to` through the same path as a ground click). */
  moveTo: (x: number, z: number) => void;
  storage: NavStorage | null;
  /** Character id: pin and fog are stored per character and zone. */
  characterId: string;
}

export interface NavHud extends Screen {
  /** The zone after `welcome` and its scene once loaded (null = no map: flat placeholder). */
  setZone(zone: ZoneInfo, scene: ZoneScene | null): void;
  /** `map` key: opens or closes the zone map overlay. */
  toggleMap(): void;
  readonly mapOpen: boolean;
  /** `minimap_zoom_in` (+1) / `minimap_zoom_out` (−1): steps through `MINIMAP_ZOOM_RADII_M`. */
  zoomMinimap(steps: number): void;
  /** False pauses redraws (game menu open, world not rendered, tab hidden). */
  setActive(active: boolean): void;
  /** Stops timers, closes the map, saves the fog (leaving the world). */
  destroy(): void;
}

/** Nav tick period (≤ 10 Hz redraws, docs §7.3). */
export const NAV_TICK_MS = 100;
/** Fastest minimap redraw while the camera turns in rotating mode. */
export const MINIMAP_TURN_MS = 33;

function now(): number {
  return typeof performance === 'undefined' ? Date.now() : performance.now();
}

/**
 * Creates the orientation HUD (compass, minimap, zone map, area banner) of one world visit.
 * Wires the pure state
 * (`NavModel`, `compassModel`, `circleMarks`) to the views (compass, minimap, zone map, area
 * banner) and owns the timing. One `requestAnimationFrame` loop while active (or while the map is
 * open):
 *
 * - nav tick every `NAV_TICK_MS` (100 ms = 10 Hz): area tracking + banner, fog reveal, area
 *   label, compass markers, minimap redraw, map redraw;
 * - between ticks only the compass follows the camera (bearing change > 0.5°), and in rotating
 *   mode the minimap redraws on a bearing change at most every `MINIMAP_TURN_MS` (so turning the
 *   camera does not stutter).
 *
 * Nothing here is unit-tested (DOM, canvas, rAF); the logic it calls is.
 */
export function createNavHud(options: NavHudOptions): NavHud {
  const { t, settings, source } = options;
  const model = new NavModel({
    guide: options.guide,
    storage: options.storage,
    characterId: options.characterId,
  });

  let ui: InterfaceSettings = settings.get().interface;
  let active = true;
  let destroyed = false;
  let rafId: number | null = null;
  let lastTick = Number.NEGATIVE_INFINITY;
  let lastMinimapDraw = Number.NEGATIVE_INFINITY;
  let lastCompassBearing: number | null = null;
  let lastMinimapBearing: number | null = null;

  let raster: HTMLCanvasElement | null = null;
  let rasterZoneId: string | null = null;
  let rasterHasScene = false;

  let map: { handle: OverlayHandle; view: ZoneMapView } | null = null;

  // --- views -------------------------------------------------------------------------------

  const compass = createCompassView(t);
  const banner = createAreaBannerView();

  const writeInterface = (patch: Partial<InterfaceSettings>) => {
    const current: ClientSettings = settings.get();
    try {
      settings.set({ ...current, interface: { ...current.interface, ...patch } });
    } catch {
      // Invalid values never reach the store (clamped before); nothing to show the player.
    }
  };

  const zoomMinimap = (steps: number) => {
    const current = settings.get().interface.minimapZoom;
    const next = stepMinimapZoom(current, steps);
    if (next !== current) writeInterface({ minimapZoom: next });
  };

  const minimap = createMinimapView({
    t,
    onZoom: zoomMinimap,
    onToggleRotate: () =>
      writeInterface({ minimapRotate: !settings.get().interface.minimapRotate }),
    onClick: (px, py, radiusPx) => {
      const zone = model.zone;
      const pose = source.selfPose();
      if (!zone || !pose) return;
      const point = circleToWorld(
        {
          centerX: pose.x,
          centerZ: pose.z,
          bearing: ui.minimapRotate ? source.cameraBearing() : 0,
          radiusM: minimapRadiusM(ui.minimapZoom),
          radiusPx,
        },
        px,
        py,
      );
      if (!point) return;
      const target = clampToZone(point.x, point.z, zone.width, zone.depth);
      options.moveTo(target.x, target.z);
    },
  });

  const element = el(
    'div',
    { className: 'nav-hud' },
    compass.element,
    minimap.element,
    banner.element,
  );

  // --- drawing -----------------------------------------------------------------------------

  const findEntity = (id: number): NavEntity | null => {
    for (const entity of source.entities()) if (entity.id === id) return entity;
    return null;
  };

  const updateCompass = (pose: { x: number; z: number } | null, bearing: number) => {
    lastCompassBearing = bearing;
    if (!ui.showCompass) return;
    const markers: CompassMarkerInput[] = [];
    // The town marker leads home; inside the town it would only sit under the own feet.
    const town = model.zoneGuide.town;
    if (town && model.area?.kind !== 'town') markers.push({ id: 'town', x: town.x, z: town.z });
    const pin = model.pin;
    if (pin) markers.push({ id: 'pin', x: pin.x, z: pin.z });
    const targetId = source.targetId();
    const target = targetId === null ? null : findEntity(targetId);
    if (target && !target.dead) markers.push({ id: 'target', x: target.x, z: target.z });
    compass.update(compassModel(bearing, pose, markers));
  };

  const drawMinimap = (pose: { x: number; z: number; heading: number } | null, bearing: number) => {
    lastMinimapBearing = bearing;
    lastMinimapDraw = now();
    if (!ui.showMinimap) return;
    if (!pose || !model.zone) {
      minimap.draw(null);
      return;
    }
    const mapBearing = ui.minimapRotate ? bearing : 0;
    const radiusM = minimapRadiusM(ui.minimapZoom);
    const view = { centerX: pose.x, centerZ: pose.z, bearing: mapBearing, radiusM };
    minimap.draw({
      view,
      heading: pose.heading,
      raster,
      rasterPxPerM: RASTER_PX_PER_M,
      showNorth: ui.minimapRotate,
      marks: (radiusPx) =>
        circleMarks({ ...view, radiusPx }, source.entities(), {
          selfLevel: source.selfLevel(),
          conBands: model.conBands,
          targetId: source.targetId(),
          pin: model.pin,
          town: model.zoneGuide.town,
        }),
    });
  };

  const drawMap = (pose: { x: number; z: number; heading: number } | null) => {
    if (!map) return;
    const selfLevel = source.selfLevel();
    const targetId = source.targetId();
    const dots: ZoneMapDot[] = [];
    for (const entity of source.entities()) {
      dots.push({
        x: entity.x,
        z: entity.z,
        ...entityMarkStyle(entity, selfLevel, model.conBands, targetId),
      });
    }
    // The target last (on top).
    dots.sort((a, b) => Number(a.ring) - Number(b.ring));
    map.view.setPinPresent(model.pin !== null);
    map.view.draw({
      raster,
      fog: model.fog,
      fogVersion: model.fogVersion,
      self: pose,
      dots,
      pin: model.pin,
      town: model.zoneGuide.town,
    });
  };

  const updateAreaLabel = () => {
    const area = model.area;
    const zone = model.zone;
    minimap.setAreaLabel(area ? t(area.nameKey) : zone ? t(zone.nameKey) : '');
  };

  const navTick = (time: number) => {
    lastTick = time;
    const pose = source.selfPose();
    const bearing = source.cameraBearing();
    const update = model.tick(pose, time);
    if (update.entered) {
      const sub = areaSubtitle(update.entered);
      banner.show(t(update.entered.nameKey), sub ? t(sub.key, sub.params) : null);
    }
    updateAreaLabel();
    updateCompass(pose, bearing);
    drawMinimap(pose, bearing);
    drawMap(pose);
  };

  const frame = (time: number) => {
    if (active && time - lastTick >= NAV_TICK_MS) {
      navTick(time);
      return;
    }
    if (active) {
      const bearing = source.cameraBearing();
      if (ui.showCompass && bearingChanged(lastCompassBearing, bearing)) {
        updateCompass(source.selfPose(), bearing);
      }
      if (
        ui.showMinimap &&
        ui.minimapRotate &&
        time - lastMinimapDraw >= MINIMAP_TURN_MS &&
        bearingChanged(lastMinimapBearing, bearing)
      ) {
        drawMinimap(source.selfPose(), bearing);
      }
    } else if (map && time - lastTick >= NAV_TICK_MS) {
      // Paused HUD (e.g. the app gates on open overlays) but the map is open: keep it live.
      lastTick = time;
      drawMap(source.selfPose());
    }
  };

  const loop = (time: number) => {
    rafId = null;
    if (destroyed) return;
    frame(time);
    schedule();
  };

  const schedule = () => {
    if (rafId !== null || destroyed || !(active || map)) return;
    if (typeof requestAnimationFrame !== 'function') return;
    rafId = requestAnimationFrame(loop);
  };

  const cancel = () => {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    rafId = null;
  };

  // --- settings ----------------------------------------------------------------------------

  const applySettings = (next: InterfaceSettings) => {
    ui = next;
    compass.element.hidden = !ui.showCompass;
    minimap.setMapVisible(ui.showMinimap);
    minimap.setZoomState(ui.minimapZoom, MINIMAP_ZOOM_RADII_M.length - 1, ui.minimapRotate);
    lastCompassBearing = null;
    lastMinimapBearing = null;
    // Redraw at the next frame (zoom, rotation or visibility changed).
    lastTick = Number.NEGATIVE_INFINITY;
  };
  applySettings(ui);
  const unsubscribe = settings.subscribe((next) => applySettings(next.interface));

  // --- map overlay -------------------------------------------------------------------------

  const closeMap = () => {
    map?.handle.close();
  };

  const openMap = () => {
    const zone = model.zone;
    if (!zone || map || destroyed) return;
    const title = t('ui.nav.map_title', { zone: t(zone.nameKey) });
    const view = createZoneMapView({
      t,
      title,
      mapKey: primaryKeyText(settings.get().controls.bindings, 'map', t),
      zoneWidth: zone.width,
      zoneDepth: zone.depth,
      areas: model.zoneGuide.areas,
      onSetPin: (x, z) => {
        model.setPin(x, z);
        drawMap(source.selfPose());
      },
      onClearPin: () => {
        model.clearPin();
        drawMap(source.selfPose());
      },
      onForget: () => {
        model.forgetFog();
        // Reveal the current surroundings again right away.
        model.tick(source.selfPose(), now());
        drawMap(source.selfPose());
      },
      onClose: closeMap,
    });
    const handle = options.overlays.open({
      content: view.element,
      label: title,
      variant: 'fullscreen',
      onClose: () => {
        view.destroy();
        if (map?.view === view) map = null;
      },
    });
    map = { handle, view };
    drawMap(source.selfPose());
    schedule();
  };

  // --- facade ------------------------------------------------------------------------------

  const setZone = (zone: ZoneInfo, scene: ZoneScene | null) => {
    if (destroyed) return;
    if (map && model.zone && model.zone.id !== zone.id) closeMap();
    model.setZone(zone, now());
    // A null scene after a real one of the same zone (reconnect `welcome`) keeps the real raster.
    const keep = rasterZoneId === zone.id && rasterHasScene && scene === null;
    if (!keep && (rasterZoneId !== zone.id || scene !== null || raster === null)) {
      raster = paintRaster(minimapRasterSpec(scene, { width: zone.width, depth: zone.depth }));
      rasterZoneId = zone.id;
      rasterHasScene = scene !== null;
    }
    const town = model.townArea;
    compass.setMarkerTitle('town', town ? t('ui.nav.marker_town', { name: t(town.nameKey) }) : '');
    compass.setMarkerTitle('pin', t('ui.nav.marker_pin'));
    updateAreaLabel();
    lastTick = Number.NEGATIVE_INFINITY;
    schedule();
  };

  schedule();

  return {
    element,
    setZone,
    toggleMap() {
      if (map) closeMap();
      else openMap();
    },
    get mapOpen() {
      return map !== null;
    },
    zoomMinimap,
    setActive(next) {
      if (destroyed || next === active) return;
      active = next;
      if (!active) {
        banner.hide();
        model.flush(now());
        if (!map) cancel();
      } else {
        lastTick = Number.NEGATIVE_INFINITY;
        schedule();
      }
    },
    destroy() {
      if (destroyed) return;
      closeMap();
      destroyed = true;
      cancel();
      unsubscribe();
      banner.destroy();
      minimap.destroy();
      model.flush(now());
      element.remove();
    },
  };
}
