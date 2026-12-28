/**
 * M6.2 world atlas (docs/milestones/M6.2.md §12): the painted map of the whole zone, also the
 * source the minimap crops, with waystones (discovered ones glow), landmarks, regions with level
 * ranges, roads and the explored-area fog; a click on a discovered stone while standing
 * at a stone starts `waystone_travel`. Owner W5 (apps/client/src/ui/atlas/**). Photo mode (W4)
 * opens it through `createWorldAtlas` with everything discovered.
 *
 * FINAL CONTRACT (designer). Add members only.
 */
import type { WorldBox } from './atlas-sea-draw';
import type { OpenGully } from '@ronnage/shared';
import type { ConBandRules, WorldGuideZone, ZoneScene } from '@ronnage/content-schema';
import type { QuestNpcMark } from '@ronnage/shared';
import type { Translate } from '../../i18n';
import type { PersonNow } from '../../npc/npc-guide';
import type { QuestHuntView, QuestTarget } from '../../quests/contracts';
import type { EventPlace } from '../nav/event-places';
import type { FindPlace } from '../nav/find-draw';
import type { FriendPlace } from '../nav/friend-draw';
import type { PortalPlace } from '../nav/portal-draw';
import type { QuestPlace, TrackedQuest } from '../nav/quest-map';
import type { FogGrid } from '../nav/fog';
import type { ShownFog } from '../nav/known-regions';
import type { MarkStyle } from '../nav/marks';

/** M6.2 (W5, added member): an AOI entity dot on the atlas (same style as the minimap). */
export interface AtlasDot extends MarkStyle {
  x: number;
  z: number;
}

/** A character of the zone on the atlas of staff (`MapRights.characters`), wherever it stands. */
export interface AtlasCharacter {
  readonly id: number;
  readonly name: string;
  readonly level: number;
  readonly x: number;
  readonly z: number;
  /** A bot of the server: smaller, without a name. */
  readonly bot: boolean;
  readonly dead: boolean;
  /** The selected target. */
  readonly ring: boolean;
}

/** M6.1: what the running and offered quests put on the map (`ui/nav/quest-map.ts`). */
export interface AtlasQuests {
  /** Marks of people by id; `trivial` ones wait for the switch in the legend. */
  readonly people: readonly (readonly [string, QuestNpcMark])[];
  readonly places: readonly QuestPlace[];
  /** The block „Sledované úkoly“ of the side panel. */
  readonly tracked: readonly TrackedQuest[];
}

/**
 * M4.17 (docs/milestones/M4.17.md §M5, §M24): what a left click on a map may do besides selecting a
 * stone. Decided by `admin/map-rights.ts`; the server checks `jump` again.
 */
export interface MapRights {
  /** Walk to the clicked ground: only in the staff test mode („Super režim“). */
  readonly walk: boolean;
  /** Jump to any waystone, also an undiscovered one: gm and admin. */
  readonly jump: boolean;
  /** ADR 0062: all players and bots of the zone (`setCharacters`) and their legend: gm and admin. */
  readonly characters: boolean;
}

/** An ordinary player: a map is for looking. */
export const NO_MAP_RIGHTS: MapRights = {
  walk: false,
  jump: false,
  characters: false,
};

export interface WorldAtlasOptions {
  zoneId: string;
  /** The baked zone scene (ground, props, biome, height) the atlas paints once into a canvas. */
  scene: ZoneScene;
  /** Areas, waystones and respawn points of the zone (`__WORLD_GUIDE__`). */
  guide: WorldGuideZone;
  t: Translate;
  /** Explored-area fog (`ronnage.mapfog.v1.*`); null = everything revealed (photo mode). */
  fog: FogGrid | null;
  /** Called when the player clicks a discovered stone while `nearWaystone` is set. */
  onTravel?: (waystoneId: string) => void;
  /** P1: gullies of a zone with a tide: small arrows on the painting. */
  gullies?: readonly OpenGully[];
  // --- added members (W5): the in-game map wiring of `ui/nav` --------------------------------
  /** M6: people of the zone: marks from `PERSON_MIN_ZOOM` on in explored places, and in the legend. */
  people?: readonly PersonNow[];
  /** Zone name key for the header (`zone.greenhollow.name`). */
  zoneNameKey?: string;
  /** Difficulty bands for the colour of region level ranges (`WorldGuide.conBands`). */
  conBands?: ConBandRules | null;
  /** Text of the `map` key (hint line, `setMapKey` updates it); omitted = no hint (photo mode). */
  mapKey?: string;
  /**
   * M4.14: true for a `KeyboardEvent.code` bound to the `map` action now. The viewport uses
   * `+ = - Home` and the arrows itself; a key the player bound to the map must close it instead.
   */
  isMapKey?: (code: string) => boolean;
  /** M4.15: left click on the ground, only with `MapRights.walk` (M4.17, `setRights`). */
  onWalk?: (x: number, z: number) => void;
  /** M4.17: left click on a stone or its row in the side list, only with `MapRights.jump`. */
  onJump?: (waystoneId: string) => void;
  /** Switch „Pocestní“ of the legend (`MapRights.characters`), kept on this device. */
  botsSwitch?: { get(): boolean; set(on: boolean): void };
  /** Close button (the overlay host closes the overlay); omitted = no button (photo mode). */
  onClose?: () => void;
  /**
   * Paint the whole map synchronously before returning; default: sliced over frames, except with
   * `fog: null` (photo mode), which paints at once.
   */
  paintSync?: boolean;
}

export interface WorldAtlas {
  /** Root element; the caller mounts it (HUD overlay slot or photo container). */
  readonly element: HTMLElement;
  /**
   * M4.15: every opening shows the own marker in the middle (zoom of the last time, at least
   * `ATLAS_OPEN_ZOOM`); call `setSelf` before, so the first frame is right already.
   */
  open(): void;
  close(): void;
  isOpen(): boolean;
  /** Own character marker (metres, heading in the protocol convention). */
  setSelf(x: number, z: number, heading: number): void;
  /** Known waystone and landmark ids (from `discoveries` / `discovery_found`). */
  setDiscoveries(waystones: ReadonlySet<string>, landmarks: ReadonlySet<string>): void;
  /** The discovered stone the character stands at (travel enabled), null otherwise. */
  setNearWaystone(waystoneId: string | null): void;
  /** M6.3: the stones recharge: every trip waits and says how long (null = ready). */
  setTravelRest(rest: { readonly seconds: number; readonly share: number } | null): void;
  /** Repaints the fog layer after reveals (cheap; the base painting is cached). */
  refreshFog(): void;
  /**
   * The painted base map (ground, relief shading, water, forests, roads, labels) as a canvas
   * of `size` px per side covering the whole zone; the minimap crops it.
   */
  baseCanvas(): HTMLCanvasElement;
  /**
   * The sea beyond the edge of the zone, under the same rules as the painting: `ctx` stands in metres of the world,
   * `box` = what is seen, `pxPerM` = pixels of the canvas per metre. Nothing without a sea or before `painted`.
   */
  readonly drawBeyond: (ctx: CanvasRenderingContext2D, box: WorldBox, pxPerM: number) => void;
  dispose(): void;
  // --- added members (W5) -----------------------------------------------------------------
  /** Resolves once the base map is fully painted (sliced painting; photo mode waits for it). */
  readonly ready: Promise<void>;
  /** M6.1: somebody waits for the picture: paints a little more at once (nothing when it is done). */
  paintMore(): void;
  /** True once the base map is fully painted. */
  readonly painted: boolean;
  /** Bumped whenever `baseCanvas()` changed (painting progress); the minimap redraws then. */
  readonly baseVersion: number;
  /**
   * Replaces the fog grid; null = everything revealed. M4.17: `paper` of a `ShownFog` gives the soft
   * edge; with `unfold` the difference to the last picture clears in `UNFOLD_MS` while the map is open.
   */
  setFog(fog: FogGrid | ShownFog | null, unfold?: boolean): void;
  /** M4.17: what a left click may do now (default `NO_MAP_RIGHTS`); also while the map is open. */
  setRights(rights: MapRights): void;
  /** Mob and player dots of the client's AOI state. */
  setDots(dots: readonly AtlasDot[]): void;
  /** Everybody in the zone for staff; they are drawn once, so leave them out of `setDots`. */
  setCharacters(characters: readonly AtlasCharacter[]): void;
  /** M4.15: the end of the running walk (gold flag, dashed line from the own marker). */
  setDestination(point: { x: number; z: number } | null): void;
  /** M4.15: a short message inside the map (it covers the HUD notices). */
  showNotice(text: string): void;
  /** Own level (and optionally the bands) for the colours of the level ranges. */
  setSelfLevel(level: number, bands?: ConBandRules | null): void;
  /** M4.14: text of the current `map` key for the hint line (it follows a rebinding). */
  setMapKey(keyText: string): void;
  /** M6.1: marks of people and the areas of the tracked quests; the legend shows them from then on. */
  setQuests(quests: AtlasQuests): void;
  /** M6.5: the same people as in the options, those who walk at their places of this moment. */
  setPeople(people: readonly PersonNow[]): void;
  /** M4.18: rare creatures of the own hunts that are here now (star with the name under the pointer). */
  setRares(rares: readonly QuestHuntView[]): void;
  /** R2.3: the step of an event that runs and its open fires; the legend shows them from then on. */
  setEvents(places: readonly EventPlace[]): void;
  /** R2.4: portals that are open. */
  setPortals(places: readonly PortalPlace[]): void;
  /** P1: today's find of the ebb, null = none. */
  setFind(place: FindPlace | null): void;
  /** D1: the own bond with names; the legend shows it from then on. */
  setFriends(friends: readonly FriendPlace[], targetId: number | null): void;
  /** M6.1 „Ukázat na mapě“: the view goes to this place and marks it until the map closes. */
  focusPlace(target: QuestTarget): void;
  /** Centres the view on the own marker (zoomed in). */
  focusSelf(): void;
}

export type CreateWorldAtlas = (options: WorldAtlasOptions) => WorldAtlas;
