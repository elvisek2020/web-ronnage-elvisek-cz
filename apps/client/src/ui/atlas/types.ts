/**
 * M6.2 world atlas (docs/milestones/M6.2.md §12): the painted map of the whole zone, also the
 * source the minimap crops, with waystones (discovered ones glow), landmarks, regions with level
 * ranges, roads, the explored-area fog and the pin; a click on a discovered stone while standing
 * at a stone starts `waystone_travel`. Owner W5 (apps/client/src/ui/atlas/**). Photo mode (W4)
 * opens it through `createWorldAtlas` with everything discovered.
 *
 * FINAL CONTRACT (designer). Add members only.
 */
import type { ConBandRules, WorldGuideZone, ZoneScene } from '@ronnage/content-schema';
import type { Translate } from '../../i18n';
import type { FogGrid } from '../nav/fog';
import type { MarkStyle } from '../nav/marks';

/** M6.2 (W5, added member): an AOI entity dot on the atlas (same style as the minimap). */
export interface AtlasDot extends MarkStyle {
  x: number;
  z: number;
}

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
  // --- added members (W5): the in-game map wiring of `ui/nav` --------------------------------
  /** Zone name key for the header (`zone.greenhollow.name`). */
  zoneNameKey?: string;
  /** Difficulty bands for the colour of region level ranges (`WorldGuide.conBands`). */
  conBands?: ConBandRules | null;
  /** Text of the `map` key (hint line); omitted = no hint (photo mode). */
  mapKey?: string;
  /** Left click on the map (not on a stone): place the pin. Omitted = no pin. */
  onSetPin?: (x: number, z: number) => void;
  /** Right click / "Odebrat špendlík". */
  onClearPin?: () => void;
  /** "Zapomenout prozkoumaná místa". */
  onForget?: () => void;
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
  open(): void;
  close(): void;
  isOpen(): boolean;
  /** Own character marker (metres, heading in the protocol convention). */
  setSelf(x: number, z: number, heading: number): void;
  /** Known waystone and landmark ids (from `discoveries` / `discovery_found`). */
  setDiscoveries(waystones: ReadonlySet<string>, landmarks: ReadonlySet<string>): void;
  /** The discovered stone the character stands at (travel enabled), null otherwise. */
  setNearWaystone(waystoneId: string | null): void;
  /** Repaints the fog layer after reveals (cheap; the base painting is cached). */
  refreshFog(): void;
  /**
   * The painted base map (ground, relief shading, water, forests, roads, labels) as a canvas
   * of `size` px per side covering the whole zone; the minimap crops it.
   */
  baseCanvas(): HTMLCanvasElement;
  dispose(): void;
  // --- added members (W5) -----------------------------------------------------------------
  /** Resolves once the base map is fully painted (sliced painting; photo mode waits for it). */
  readonly ready: Promise<void>;
  /** True once the base map is fully painted. */
  readonly painted: boolean;
  /** Bumped whenever `baseCanvas()` changed (painting progress); the minimap redraws then. */
  readonly baseVersion: number;
  /** Replaces the fog grid (zone change, "forget"); null = everything revealed. */
  setFog(fog: FogGrid | null): void;
  /** Mob and player dots of the client's AOI state. */
  setDots(dots: readonly AtlasDot[]): void;
  setPin(pin: { x: number; z: number } | null): void;
  /** Own level (and optionally the bands) for the colours of the level ranges. */
  setSelfLevel(level: number, bands?: ConBandRules | null): void;
  /** Centres the view on the own marker (zoomed in). */
  focusSelf(): void;
}

export type CreateWorldAtlas = (options: WorldAtlasOptions) => WorldAtlas;
