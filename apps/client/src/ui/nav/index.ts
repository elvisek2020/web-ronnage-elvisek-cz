/**
 * M4.5 orientation HUD (docs/milestones/M4.5.md §7.2–7.5): compass, minimap, zone map (M) with
 * the explored-area fog, area banner. Client only: it draws the zone scene the build already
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
 *
 * M6.2 (docs/milestones/M6.2.md §12.1, docs/modules/client-world-map.md): once the zone scene is
 * loaded the `map` key opens the painted world atlas (`ui/atlas`) instead of the M4.5 zone map
 * (which stays the fallback for a zone without a scene); the minimap crops the atlas' painted
 * base once it is ready and shows the waystones; the area banner skips a repeated region
 * (`AreaAnnouncer`, the `valley` catch-all).
 */
import type { NpcGuideEntry, WorldGuide, WorldGuideArea, ZoneScene } from '@ronnage/content-schema';
import type { ZoneInfo } from '@ronnage/protocol';
import { openGullies, type QuestMarkKind } from '@ronnage/shared';
import type { Translate } from '../../i18n/translator';
import { primaryKeyText } from '../../input/keymap';
import { isPhoneMode } from '../../input/phone-mode';
import { totemsOf, type FameTotem } from '../../fame/totems';
import { bakedNpcGuide, npcsOfZone, placed } from '../../npc/npc-guide';
import type { WalkerSource } from '../../npc/walkers';
import { conLevel } from '../../party/own-body';
import type { ClientSettings, InterfaceSettings, SettingsStore } from '../../settings';
import { MINIMAP_ZOOM_RADII_M } from '../../settings/settings-schema';
import { bakedTideGuide } from '../../tide/tide-now';
import { isFrameDue } from '../../util/frame-pace';
import {
  createWorldAtlas,
  NO_MAP_RIGHTS,
  type AtlasDot,
  type AtlasCharacter,
  type MapRights,
  type WorldAtlas,
} from '../atlas';
import { nearestCompassWaystone, shownWaystones } from '../atlas/atlas-model';
import { el, type Screen } from '../dom';
import type { AtlasThumbnailSource, QuestStore, QuestTarget } from '../../quests/contracts';
import { shownMetres } from '../../quests/quest-target';
import { atlasArch, sideOf } from '../../quests/quest-ways';
import { createAtlasThumbnail, type ThumbnailHandle } from '../atlas/atlas-thumbnail';
import type { OverlayHandle, OverlayHost } from '../overlay';
import { createAreaBannerView } from './area-banner-view';
import { AreaAnnouncer, areaSubtitle } from './area-tracker';
import { ArrivalLine } from './arrival-line';
import {
  COMPASS_ROUTE_MIN_M,
  bearingChanged,
  compassModel,
  type CompassMarkerInput,
} from './compass-model';
import { createCompassView, friendMarker } from './compass-view';
import { clampToZone, distance } from './geometry';
import {
  circleMarks,
  entityMarkStyle,
  minimapRadiusM,
  peopleOfQuests,
  stepMinimapZoom,
  type MarkEntity,
} from './marks';
import { leadsToEvent, metresToEvent, type EventPlace } from './event-places';
import type { FindPlace } from './find-draw';
import type { FriendPlace } from './friend-draw';
import type { PortalPlace } from './portal-draw';
import { createMinimapView, type TideLine } from './minimap-view';
import { NavModel } from './nav-model';
import {
  huntPlaces,
  minimapAreas,
  peopleMarks,
  questGoals,
  rareSightings,
  trackedPlaces,
  trackedQuests,
  type QuestGoals,
} from './quest-map';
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
  /** M4.19: `PlayerState.bot`. */
  bot?: boolean;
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
  /** M4.15: where the character is walking to (`route-target.ts`), null when nowhere. */
  destination(): { x: number; z: number } | null;
}

/** Storage used for the explored-area fog (localStorage; null = memory only). */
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
  /**
   * Click on the ground of the atlas or the zone map with `MapRights.walk` (M4.17, staff test mode only):
   * walk there (the app sends `move_to` through the same path as a ground click).
   */
  moveTo: (x: number, z: number) => void;
  storage: NavStorage | null;
  /** Character id: the fog is stored per character and zone. */
  characterId: string;
  /** M6.2: a click on a known waystone in the atlas while standing at a known stone. */
  onTravel?: (waystoneId: string) => void;
  /**
   * M4.17: a click on the minimap opens the map like the `map` key does (the first-steps guide and the
   * window buttons follow). Without it the HUD opens it itself.
   */
  openMap?: () => void;
  /** M4.17: a click on any waystone in the atlas with `MapRights.jump` (staff). */
  onJump?: (waystoneId: string) => void;
  /** ADR 0062: everybody of the zone on the atlas of staff (`admin/staff-map.ts`). */
  staffMap?: {
    setOpen(open: boolean): void;
    characters(
      seen: Iterable<MarkEntity>,
      options: { showBots: boolean; targetId: number | null },
    ): { characters: readonly AtlasCharacter[]; taken: ReadonlySet<number> };
  };
  /** M6.1: marks of people, goal of the first tracked quest, areas in the atlas. */
  quests?: QuestStore;
  /**
   * M6.1: the banner of an entered area goes here (one queue with the other moments of the HUD) instead
   * of the own one.
   */
  announceArea?: (title: string, subtitle: string | null) => void;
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
  /**
   * M4.15: a veil hides a jump to another place (respawn, waystone, teleport). Up: the banner of the
   * old area goes and the minimap names the new place at once. Down: the new area is announced.
   */
  setVeiled(veiled: boolean): void;
  /**
   * M6.3: something to say about the arrival at a place whose banner is up or comes within
   * `ARRIVAL_BANNER_MS`: `subtitle` becomes its second line (null = the banner says enough). Without
   * such a banner `otherwise` runs (a notice). Never both.
   */
  withBanner(subtitle: string | null, otherwise: () => void): void;
  /** Stops timers, closes the map, saves the fog (leaving the world). */
  destroy(): void;
  /**
   * M6.2: known waystones and landmark areas (`discoveries` / `discovery_found`). M4.17: every known
   * waystone uncovers its region; `fresh` = just found, so the map shows it happen.
   */
  setDiscoveries(
    waystones: ReadonlySet<string>,
    landmarks: ReadonlySet<string>,
    fresh?: boolean,
  ): void;
  /** M4.17: what a click on the maps may do now (default: nothing but looking). */
  setMapRights(rights: MapRights): void;
  /** M6.2: the known stone the character stands at (travel from the atlas), null otherwise. */
  setNearWaystone(waystoneId: string | null): void;
  /** M6.3: the stones recharge (null = ready): the atlas offers the trip but waits like the panel. */
  setTravelRest(rest: { readonly seconds: number; readonly share: number } | null): void;
  /** M6.5: where the people who walk are now (feature `walkers`); without it everybody stands where the guide says. */
  setWalkers(source: Pick<WalkerSource, 'placeOf'> | null): void;
  /** R2.3: the step of an event that runs and its open fires (feature `event-chains`); empty = nothing goes on. `source` = who else shows one (Pan domácí while he is at home). */
  setEvents(places: readonly EventPlace[], source?: string): void;
  /** R2.4: the open portals of the zone (feature `portals`); only the atlas marks them. */
  setPortals(places: readonly PortalPlace[]): void;
  /** P1: what the sea does now (feature `tide`); shown under the minimap while the character is in its land. */
  setTide(line: TideLine | null): void;
  /** P1: where today's find of the ebb lies (feature `finds`), null = nowhere. */
  setFind(place: FindPlace | null): void;
  /** D1: the own bond (feature `party`), asked at every redraw; null = none. Without it nothing on the maps is different. */
  setFriends(source: (() => readonly FriendPlace[]) | null): void;
  /** D2: where the own companion is (feature `sidekick`), asked with every redraw; null = he is at home or nobody has one. */
  setCompanion(placeOf: (() => { readonly x: number; readonly z: number } | null) | null): void;
  /** M6.2: the world atlas of the current zone (null before its scene is loaded). */
  readonly atlas: WorldAtlas | null;
  /**
   * M4.15: an answer to a map click (refused, walk ended) shown inside the open map, which covers
   * the HUD notices; nothing when no map is open.
   */
  showMapNotice(text: string): void;
  /** M6.1 „Ukázat na mapě“: opens the atlas around this place and marks it. */
  showOnMap(target: QuestTarget): void;
  /** M6.1: the painted atlas as a small picture (window „Úkoly“), null until it is ready. */
  readonly atlasThumbnail: AtlasThumbnailSource;
}

/** Nav tick period (≤ 10 Hz redraws, docs §7.3). */
export const NAV_TICK_MS = 100;
/** M6.3: so long after an arrival (or the end of its veil) the banner of the place may still come. */
export const ARRIVAL_BANNER_MS = 700;
/** M6.5: the marks of people who walk move in the open atlas this often. */
const ATLAS_PEOPLE_MS = 500;
/** Fastest minimap redraw while the camera turns in rotating mode. */
export const MINIMAP_TURN_MS = 33;

/** P1: the land of the tide, and how long its line stays after the last step in it (ms): its edge runs in steps of 8 m along the coast. */
const TIDE_BIOME = 'tide_flats';
const TIDE_STAYS_MS = 3_000;

const NO_GOALS: QuestGoals = { first: null, next: null };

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
  let rasterPxPerM = RASTER_PX_PER_M;
  let rasterZoneId: string | null = null;
  let rasterHasScene = false;

  let map: { handle: OverlayHandle; view: ZoneMapView } | null = null;
  // M6.2: the painted world atlas of the zone (replaces the zone map once the scene is loaded).
  let atlas: WorldAtlas | null = null;
  let atlasZoneId: string | null = null;
  let atlasHandle: OverlayHandle | null = null;
  let atlasFogVersion = -1;
  /** M4.17: a region was uncovered since the atlas drew last. */
  let regionFound = false;
  let mapRights: MapRights = NO_MAP_RIGHTS;
  let waystonesKnown: ReadonlySet<string> = new Set();
  let landmarksKnown: ReadonlySet<string> = new Set();
  let nearWaystoneId: string | null = null;
  let travelRest: { readonly seconds: number; readonly share: number } | null = null;
  /** M6: the people of the zone (marks of the minimap and the atlas). */
  let people: readonly NpcGuideEntry[] = [];
  let walkers: Pick<WalkerSource, 'placeOf'> | null = null;
  const peopleHere = () => {
    const source = walkers;
    return source ? placed(people, (npcId) => source.placeOf(npcId)) : people;
  };
  let events: readonly EventPlace[] = [];
  /** Who has something to show, by its own name. */
  const eventsOf = new Map<string, readonly EventPlace[]>();
  let portals: readonly PortalPlace[] = [];
  let tideLine: TideLine | null = null;
  let tideLandAt = Number.NEGATIVE_INFINITY;
  let find: FindPlace | null = null;
  let friendsNow: (() => readonly FriendPlace[]) | null = null;
  let friends: readonly FriendPlace[] = [];
  let companionAt: Parameters<NavHud['setCompanion']>[0] = null;
  let atlasPeopleAt = Number.NEGATIVE_INFINITY;
  /** ADR 0065: the totems of the hall of fame of the zone (its map says where). */
  let totems: readonly FameTotem[] = [];
  const announcer = new AreaAnnouncer();
  let compassStoneId: string | null = null;
  // M6.1: quests on the maps.
  const { quests } = options;
  let goals: QuestGoals = NO_GOALS;
  let goalLabel = '';
  let questMarks: ReadonlyMap<string, QuestMarkKind> = new Map();
  let thumbnail: ThumbnailHandle | null = null;
  /** M4.17: the atlas was painted on since (a hidden place was found): the next picture, until it is encoded. */
  let nextThumbnail: ThumbnailHandle | null = null;
  let thumbnailVersion = -1;
  let thumbnailSize = { width_m: 0, depth_m: 0 };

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
    // M4.17: the small map opens the big one, with the character in the middle.
    onClick: () => {
      if (map || atlasHandle) return;
      if (options.openMap) options.openMap();
      else openMap();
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

  /** Goals of the tracker lines, as often as the tracker itself: both show the same metres. */
  const updateGoal = (pose: { x: number; z: number } | null) => {
    // A log that is closed for a moment (a quick return) keeps the last picture.
    if (!quests || !pose || quests.who() === null) return;
    goals = questGoals(quests, pose);
    if (!goals.next) return;
    compass.setQuestMark(goals.next.rare ? 'rare' : goals.next.kind);
    if (goals.next.goal !== goalLabel) {
      goalLabel = goals.next.goal;
      compass.setMarkerTitle('quest', goalLabel);
    }
  };
  const questsChanged = () => {
    if (!quests || quests.who() === null) return;
    goals = NO_GOALS;
    questMarks = peopleMarks(
      quests,
      people.map(({ id }) => id),
    );
    showQuestsInAtlas();
    lastTick = Number.NEGATIVE_INFINITY;
  };
  /** R2.4: on which side of the arches the character stands (`sideOf`), as the marks on the atlas count with it. */
  let atlasSide: string | null = null;
  const showQuestsInAtlas = () => {
    if (!quests || !atlas) return;
    const pose = source.selfPose();
    atlasSide = sideOf(model.zoneGuide, pose);
    const archTo = (goal: { x: number; z: number }) => atlasArch(model.zoneGuide, pose, goal);
    atlas.setQuests({
      people: people.flatMap(({ id }) => {
        const mark = quests.markOf(id);
        return mark ? [[id, mark] as const] : [];
      }),
      places: [...trackedPlaces(quests, archTo), ...huntPlaces(quests)],
      tracked: trackedQuests(quests),
    });
  };
  const unsubscribeQuests = quests?.subscribe(questsChanged);

  const updateCompass = (pose: { x: number; z: number } | null, bearing: number) => {
    lastCompassBearing = bearing;
    if (!ui.showCompass) return;
    const markers: CompassMarkerInput[] = [];
    // The town marker leads home; inside the town it would only sit under the own feet.
    const town = model.zoneGuide.town;
    if (town && model.area?.kind !== 'town') markers.push({ id: 'town', x: town.x, z: town.z });
    // M6.2: the nearest known waystone (not the one the character stands at, not next to town).
    const stone = pose ? nearestCompassWaystone(model.zoneGuide, waystonesKnown, pose, town) : null;
    if (stone) {
      markers.push({ id: 'waystone', x: stone.x, z: stone.z });
      if (stone.id !== compassStoneId) {
        compassStoneId = stone.id;
        compass.setMarkerTitle(
          'waystone',
          t('ui.atlas.waystone_tooltip', { name: t(stone.nameKey) }),
        );
      }
    }
    const walk = source.destination();
    if (walk && pose && distance(pose.x, pose.z, walk.x, walk.z) > COMPASS_ROUTE_MIN_M) {
      markers.push({ id: 'route', x: walk.x, z: walk.z });
    }
    // M6.1: the first line of the tracker the character does not stand at.
    const { next } = goals;
    if (next) markers.push({ id: 'quest', x: next.x, z: next.z, metres: shownMetres(next.metres) });
    // R2.3: unless the quest leads there already, or the character stands in the middle of it.
    const event = pose && events.find(({ kind }) => kind === 'step');
    if (event && !leadsToEvent(next, event)) {
      const metres = metresToEvent(event, pose);
      if (metres > 0)
        markers.push({ id: 'event', x: event.x, z: event.z, metres: shownMetres(metres) });
    }
    if (find?.near) markers.push({ id: 'find', x: find.x, z: find.z });
    // D1: nearer than that he is in sight, like the end of a walk.
    for (const friend of friends) {
      if (pose && distance(pose.x, pose.z, friend.x, friend.z) > COMPASS_ROUTE_MIN_M)
        markers.push({ ...friend, id: friendMarker(friend) });
    }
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
      rasterPxPerM,
      beyond: atlas?.painted === true ? atlas.drawBeyond : undefined,
      showNorth: ui.minimapRotate,
      areas: quests ? minimapAreas(quests, goals) : [],
      events,
      marks: (radiusPx) =>
        circleMarks({ ...view, radiusPx }, source.entities(), {
          selfLevel: conLevel(source.selfLevel()),
          conBands: model.conBands,
          targetId: source.targetId(),
          town: model.zoneGuide.town,
          destination: source.destination(),
          // 84 px of a phone hold no town: only who has something to do with a running quest.
          people: isPhoneMode() ? peopleOfQuests(peopleHere(), questMarks) : peopleHere(),
          totems: isPhoneMode() ? [] : totems,
          questMarks,
          goal: goals.next,
          rares: quests ? rareSightings(quests) : [],
          events,
          find,
          friends,
          companion: companionAt?.() ?? null,
          // Known ones, for staff too: nobody jumps from the minimap.
          waystones: shownWaystones(model.zoneGuide, waystonesKnown),
        }),
    });
  };

  /** M6.2: the minimap crops the atlas' painted base once it is complete. */
  const useAtlasRaster = () => {
    if (!atlas || !atlas.painted || !model.zone) return;
    raster = atlas.baseCanvas();
    rasterPxPerM = raster.width / Math.max(1, model.zone.width);
    lastTick = Number.NEGATIVE_INFINITY;
    schedule();
  };

  const drawAtlas = (pose: { x: number; z: number; heading: number } | null) => {
    if (!atlas || !atlas.isOpen()) return;
    if (pose) atlas.setSelf(pose.x, pose.z, pose.heading);
    if (pose && sideOf(model.zoneGuide, pose) !== atlasSide) showQuestsInAtlas();
    const selfLevel = conLevel(source.selfLevel());
    const targetId = source.targetId();
    const dots: AtlasDot[] = [];
    const staff = mapRights.characters
      ? options.staffMap?.characters(source.entities(), { showBots: ui.showMapBots, targetId })
      : undefined;
    atlas.setCharacters(staff?.characters ?? []);
    const friendIds = new Set(friends.map(({ entity }) => entity));
    atlas.setFriends(friends, targetId);
    for (const entity of source.entities()) {
      if (staff?.taken.has(entity.id) || friendIds.has(entity.id)) continue;
      dots.push({
        x: entity.x,
        z: entity.z,
        ...entityMarkStyle(entity, selfLevel, model.conBands, targetId),
      });
    }
    dots.sort((a, b) => Number(a.ring) - Number(b.ring));
    atlas.setDots(dots);
    if (walkers && now() - atlasPeopleAt >= ATLAS_PEOPLE_MS) {
      atlasPeopleAt = now();
      atlas.setPeople(peopleHere());
    }
    atlas.setRares(quests ? rareSightings(quests) : []);
    atlas.setDestination(source.destination());
    atlas.setSelfLevel(selfLevel);
    if (atlasFogVersion !== model.shownVersion) {
      atlasFogVersion = model.shownVersion;
      atlas.setFog(model.shownFog, regionFound);
      regionFound = false;
    }
  };

  const drawMap = (pose: { x: number; z: number; heading: number } | null) => {
    drawAtlas(pose);
    if (!map) return;
    const selfLevel = conLevel(source.selfLevel());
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
    map.view.draw({
      raster,
      fog: model.shownFog,
      fogVersion: model.shownVersion,
      self: pose,
      dots,
      town: model.zoneGuide.town,
      destination: source.destination(),
    });
  };

  const updateAreaLabel = () => {
    const area = model.area;
    const zone = model.zone;
    minimap.setAreaLabel(area ? t(area.nameKey) : zone ? t(zone.nameKey) : '');
  };

  // M6.3: an arrival waits for the banner of its place (`withBanner`).
  const arrivals = new ArrivalLine(ARRIVAL_BANNER_MS);

  const announce = (area: WorldGuideArea) => {
    const sub = areaSubtitle(area);
    const subtitle = arrivals.takenByBanner() ?? (sub ? t(sub.key, sub.params) : null);
    if (options.announceArea) options.announceArea(t(area.nameKey), subtitle);
    else banner.show(t(area.nameKey), subtitle);
  };

  // M4.15: a jump behind the veil: where it started and the area to announce once it is over.
  let veiled = false;
  let areaBeforeJump: string | null = null;
  let arrived: WorldGuideArea | null = null;

  const navTick = (time: number) => {
    lastTick = time;
    const pose = source.selfPose();
    const bearing = source.cameraBearing();
    if (friendsNow) {
      friends = friendsNow();
      compass.setFriends(friends);
    }
    const update = model.tick(pose, time);
    const { entered } = update;
    if (update.regionFound) regionFound = true;
    if (entered && entered.id !== areaBeforeJump && announcer.enter(entered)) {
      if (veiled) arrived = entered;
      else announce(entered);
    }
    if (entered) areaBeforeJump = null;
    updateAreaLabel();
    if (tideLine && pose && model.biomeAt(pose.x, pose.z) === TIDE_BIOME) tideLandAt = time;
    minimap.setTide(time - tideLandAt < TIDE_STAYS_MS ? tideLine : null);
    updateGoal(pose);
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
    } else if ((map || atlasHandle) && time - lastTick >= NAV_TICK_MS) {
      // Paused HUD (e.g. the app gates on open overlays) but the map is open: keep it live.
      lastTick = time;
      drawMap(source.selfPose());
    }
  };

  const loop = (time: number) => {
    rafId = null;
    if (destroyed) return;
    if (isFrameDue(time)) frame(time);
    schedule();
  };

  const schedule = () => {
    if (rafId !== null || destroyed || !(active || map || atlasHandle)) return;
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
    atlasHandle?.close();
  };

  /** Text of the current `map` key (the hint lines follow a rebinding). */
  /** '' = unbound (the close button then names no key). */
  const mapKeyText = () => {
    const { bindings } = settings.get().controls;
    return bindings.map.some((slot) => slot !== null) ? primaryKeyText(bindings, 'map', t) : '';
  };

  /** M4.15: left click on the atlas or the zone map; M4.17: only with the right to. */
  const walkTo = (x: number, z: number) => {
    const zone = model.zone;
    if (!zone || !mapRights.walk) return;
    const target = clampToZone(x, z, zone.width, zone.depth);
    options.moveTo(target.x, target.z);
  };

  /** M6.2: (re)creates the atlas of the current zone from its scene. */
  const createAtlas = (zone: ZoneInfo, scene: ZoneScene) => {
    atlasHandle?.close();
    atlas?.dispose();
    atlasZoneId = zone.id;
    atlasFogVersion = -1;
    model.setScene(scene);
    const created = createWorldAtlas({
      zoneId: zone.id,
      scene,
      guide: model.zoneGuide,
      people,
      t,
      fog: model.shownFog,
      zoneNameKey: zone.nameKey,
      gullies: openGullies(bakedTideGuide()?.zones[zone.id]?.gullies ?? []),
      conBands: model.conBands,
      mapKey: mapKeyText(),
      isMapKey: (code) => settings.get().controls.bindings.map.includes(code),
      onTravel: (id) => options.onTravel?.(id),
      onJump: (id) => options.onJump?.(id),
      onWalk: walkTo,
      botsSwitch: {
        get: () => ui.showMapBots,
        set: (showMapBots) => writeInterface({ showMapBots }),
      },
      onClose: closeMap,
    });
    created.setDiscoveries(waystonesKnown, landmarksKnown);
    created.setNearWaystone(nearWaystoneId);
    created.setTravelRest(travelRest);
    created.setRights(mapRights);
    atlas = created;
    if (events.length > 0) created.setEvents(events);
    if (portals.length > 0) created.setPortals(portals);
    if (find) created.setFind(find);
    showQuestsInAtlas();
    void created.ready.then(() => {
      if (atlas !== created || destroyed) return;
      useAtlasRaster();
      // M6.1: only the window „Úkoly“ wants the small picture.
      if (!quests) return;
      thumbnail?.dispose();
      thumbnailVersion = created.baseVersion;
      thumbnailSize = { width_m: scene.width_m, depth_m: scene.depth_m };
      thumbnail = createAtlasThumbnail(created.baseCanvas(), scene.width_m, scene.depth_m);
    });
  };

  const openAtlas = (zone: ZoneInfo) => {
    if (!atlas || atlasHandle || destroyed) return;
    const view = atlas;
    view.setMapKey(mapKeyText()); // M4.14: rebound since the atlas was created?
    const title = t('ui.atlas.title');
    // M4.15: known before the first frame, which is then already centred on the character.
    const pose = source.selfPose();
    if (pose) view.setSelf(pose.x, pose.z, pose.heading);
    atlasPeopleAt = Number.NEGATIVE_INFINITY;
    // Shown before the overlay opens: focus cannot move into a hidden element (M4.14).
    view.open();
    atlasHandle = options.overlays.open({
      content: view.element,
      label: `${title}: ${t(zone.nameKey)}`,
      variant: 'fullscreen',
      onClose: () => {
        view.close();
        atlasHandle = null;
        options.staffMap?.setOpen(false);
      },
    });
    options.staffMap?.setOpen(true);
    drawMap(source.selfPose());
    schedule();
  };

  const openMap = () => {
    const zone = model.zone;
    if (!zone || map || destroyed) return;
    if (atlas && atlasZoneId === zone.id) {
      openAtlas(zone);
      return;
    }
    const title = t('ui.nav.map_title', { zone: t(zone.nameKey) });
    const view = createZoneMapView({
      t,
      title,
      mapKey: mapKeyText(),
      zoneWidth: zone.width,
      zoneDepth: zone.depth,
      areas: model.zoneGuide.areas,
      onWalk: walkTo,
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
    view.setWalk(mapRights.walk);
    drawMap(source.selfPose());
    schedule();
  };

  // --- facade ------------------------------------------------------------------------------

  const setZone = (zone: ZoneInfo, scene: ZoneScene | null) => {
    if (destroyed) return;
    if (map && model.zone && model.zone.id !== zone.id) closeMap();
    model.setZone(zone, now());
    people = npcsOfZone(bakedNpcGuide(), zone.id);
    questsChanged();
    // A null scene after a real one of the same zone (reconnect `welcome`) keeps the real raster.
    const keep = rasterZoneId === zone.id && rasterHasScene && scene === null;
    if (!keep && (rasterZoneId !== zone.id || scene !== null || raster === null)) {
      raster = paintRaster(minimapRasterSpec(scene, { width: zone.width, depth: zone.depth }));
      rasterPxPerM = RASTER_PX_PER_M;
      rasterZoneId = zone.id;
      rasterHasScene = scene !== null;
      totems = totemsOf(scene?.props ?? []);
    }
    // M6.2: a new zone starts a new region announcement; the atlas follows the scene.
    if (atlasZoneId !== null && atlasZoneId !== zone.id) {
      atlasHandle?.close();
      atlas?.dispose();
      atlas = null;
      atlasZoneId = null;
      announcer.reset();
    }
    if (scene !== null && (atlas === null || atlasZoneId !== zone.id)) createAtlas(zone, scene);
    else if (atlas?.painted) useAtlasRaster();
    const town = model.townArea;
    compass.setMarkerTitle('town', town ? t('ui.nav.marker_town', { name: t(town.nameKey) }) : '');
    compass.setMarkerTitle('route', t('ui.route.marker'));
    updateAreaLabel();
    lastTick = Number.NEGATIVE_INFINITY;
    schedule();
  };

  schedule();

  return {
    element,
    setZone,
    toggleMap() {
      if (map || atlasHandle) closeMap();
      else openMap();
    },
    get mapOpen() {
      return map !== null || atlasHandle !== null;
    },
    setDiscoveries(waystones, landmarks, fresh = false) {
      waystonesKnown = new Set(waystones);
      landmarksKnown = new Set(landmarks);
      if (model.setDiscovered(waystonesKnown) && fresh) regionFound = true;
      atlas?.setDiscoveries(waystonesKnown, landmarksKnown);
      lastTick = Number.NEGATIVE_INFINITY;
      schedule();
    },
    setNearWaystone(id) {
      if (id === nearWaystoneId) return;
      nearWaystoneId = id;
      atlas?.setNearWaystone(id);
    },
    setTravelRest(rest) {
      travelRest = rest;
      atlas?.setTravelRest(rest);
    },
    setWalkers(source) {
      walkers = source;
      lastTick = Number.NEGATIVE_INFINITY;
      schedule();
    },
    setEvents(places, source = 'chain') {
      eventsOf.set(source, places);
      // The step of a chain goes before anybody else's mark: the compass shows one.
      events = [
        ...(eventsOf.get('chain') ?? []),
        ...[...eventsOf].flatMap(([from, own]) => (from === 'chain' ? [] : own)),
      ];
      const step = events.find(({ kind }) => kind === 'step');
      if (step) compass.setMarkerTitle('event', step.label);
      atlas?.setEvents(events);
      lastTick = Number.NEGATIVE_INFINITY;
      schedule();
    },
    setPortals(places) {
      portals = places;
      atlas?.setPortals(places);
    },
    setTide(line) {
      tideLine = line;
    },
    setFind(place) {
      find = place;
      compass.setMarkerTitle('find', place?.label ?? '');
      atlas?.setFind(place);
      lastTick = Number.NEGATIVE_INFINITY;
      schedule();
    },
    setFriends(source) {
      friendsNow = source;
      friends = source?.() ?? [];
      compass.setFriends(friends);
      lastTick = Number.NEGATIVE_INFINITY;
      schedule();
    },
    setCompanion(placeOf) {
      companionAt = placeOf;
    },
    setMapRights(rights) {
      mapRights = rights;
      atlas?.setRights(rights);
      map?.view.setWalk(rights.walk);
    },
    get atlas() {
      return atlas;
    },
    showMapNotice(text) {
      if (atlasHandle) atlas?.showNotice(text);
      else map?.view.showNotice(text);
    },
    showOnMap(target) {
      if (!atlas || destroyed) return;
      if (!atlasHandle) openMap();
      atlas.focusPlace(target);
    },
    atlasThumbnail: () => {
      if (atlas && !atlas.painted) atlas.paintMore();
      const { width_m: width, depth_m: depth } = thumbnailSize;
      if (atlas?.painted && thumbnail && atlas.baseVersion !== thumbnailVersion) {
        thumbnailVersion = atlas.baseVersion;
        nextThumbnail?.dispose();
        nextThumbnail = createAtlasThumbnail(atlas.baseCanvas(), width, depth);
      }
      if (nextThumbnail?.current()) {
        thumbnail?.dispose();
        thumbnail = nextThumbnail;
        nextThumbnail = null;
      }
      return thumbnail?.current() ?? null;
    },
    zoomMinimap,
    setActive(next) {
      if (destroyed || next === active) return;
      active = next;
      if (!active) {
        banner.hide();
        model.flush(now());
        if (!map && !atlasHandle) cancel();
      } else {
        lastTick = Number.NEGATIVE_INFINITY;
        schedule();
      }
    },
    setVeiled(next) {
      if (destroyed || next === veiled) return;
      veiled = next;
      if (veiled) {
        banner.hide();
        arrivals.setHeld(true);
        areaBeforeJump = model.area?.id ?? null;
        model.relocated();
        // The new place is known already (`onRelocated` runs after the figure moved).
        if (active) navTick(now());
        return;
      }
      if (arrived && active) announce(arrived);
      arrived = null;
      areaBeforeJump = null;
      arrivals.setHeld(false);
    },
    withBanner(subtitle, otherwise) {
      if (destroyed) return;
      if (banner.visible) {
        if (subtitle !== null) banner.setSubtitle(subtitle);
        return;
      }
      arrivals.wait(subtitle, otherwise);
    },
    destroy() {
      if (destroyed) return;
      closeMap();
      destroyed = true;
      arrivals.cancel();
      atlas?.dispose();
      atlas = null;
      thumbnail?.dispose();
      thumbnail = null;
      nextThumbnail?.dispose();
      nextThumbnail = null;
      cancel();
      unsubscribe();
      unsubscribeQuests?.();
      banner.destroy();
      minimap.destroy();
      model.flush(now());
      element.remove();
    },
  };
}
