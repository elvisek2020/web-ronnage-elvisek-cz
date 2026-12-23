/**
 * DOM-free state of the orientation HUD (docs/milestones/M4.5.md §7.4–7.5): the current zone and
 * its guide, the area tracker, the explored-area fog (load, reveal, throttled save) and the map
 * pin (load, set, clear). The facade (`index.ts`) owns timers and DOM and calls `tick()` at the
 * nav rate; tests drive this class directly with a fake clock and a memory storage.
 */
import type {
  WorldGuide,
  WorldGuideArea,
  WorldGuideZone,
  ZoneScene,
} from '@ronnage/content-schema';
import type { ZoneInfo } from '@ronnage/protocol';
import { zoneGuideOf } from '../../world-guide';
import { AreaTracker, type AreaUpdate } from './area-tracker';
import {
  createFog,
  encodeFog,
  loadFogGrid,
  FOG_REVEAL_RADIUS_M,
  fogSize,
  revealAround,
  type FogGrid,
} from './fog';
import { clampToZone } from './geometry';
import {
  knownRegions,
  shownFog,
  zoneRegionsOf,
  type ShownFog,
  type ZoneRegions,
} from './known-regions';
import {
  fogStorageKey,
  type KeyValueStorage,
  parsePin,
  pinStorageKey,
  safeGet,
  safeRemove,
  safeSet,
  serializePin,
  type MapPin,
} from './nav-storage';

/** The fog is written at most this often while it changes (and always on `flush`). */
export const FOG_SAVE_INTERVAL_MS = 5_000;

export interface NavModelOptions {
  guide: WorldGuide | null;
  storage: KeyValueStorage | null;
  characterId: string;
}

export class NavModel {
  private readonly guide: WorldGuide | null;
  private storage: KeyValueStorage | null;
  private readonly characterId: string;
  private zoneInfo: ZoneInfo | null = null;
  private zoneGuideValue: WorldGuideZone = { areas: [], town: null };
  private fogGrid: FogGrid | null = null;
  private fogDirty = false;
  private lastFogSave = Number.NEGATIVE_INFINITY;
  private pinValue: MapPin | null = null;
  private readonly tracker = new AreaTracker<WorldGuideArea>([]);
  /** Bumped whenever the fog changes (the map redraws its fog layer only then). */
  fogVersion = 0;
  // M4.17: the regions of the known waystones, derived and never stored.
  private regions: ZoneRegions | null = null;
  private discovered: ReadonlySet<string> = new Set();
  private known: ReadonlySet<number> = new Set();
  private regionsVersion = 0;
  private shown: { version: number; fog: ShownFog } | null = null;

  constructor(options: NavModelOptions) {
    this.guide = options.guide;
    this.storage = options.storage;
    this.characterId = options.characterId;
  }

  get zone(): ZoneInfo | null {
    return this.zoneInfo;
  }

  get zoneGuide(): WorldGuideZone {
    return this.zoneGuideValue;
  }

  get conBands(): WorldGuide['conBands'] | null {
    return this.guide?.conBands ?? null;
  }

  get fog(): FogGrid | null {
    return this.fogGrid;
  }

  /** M4.17: what the maps draw: the own steps and the regions of the known waystones. */
  get shownFog(): ShownFog | null {
    if (!this.fogGrid) return null;
    const version = this.shownVersion;
    if (this.shown?.version !== version) {
      this.shown = { version, fog: shownFog(this.fogGrid, this.regions, this.known) };
    }
    return this.shown.fog;
  }

  /** Grows with every change of `shownFog`. */
  get shownVersion(): number {
    return this.fogVersion + this.regionsVersion;
  }

  /** M4.17: the scene of the zone is loaded: its region cells. */
  setScene(scene: Pick<ZoneScene, 'biome'> | null): void {
    this.regions = zoneRegionsOf(scene, this.zoneGuideValue.waystones ?? []);
    this.updateRegions();
  }

  /** M4.17: waystones the server remembers. True when they uncover another region. */
  setDiscovered(waystones: ReadonlySet<string>): boolean {
    this.discovered = waystones;
    return this.updateRegions();
  }

  private updateRegions(): boolean {
    const next = this.regions ? knownRegions(this.regions, this.discovered) : new Set<number>();
    if (next.size === this.known.size && [...next].every((id) => this.known.has(id))) return false;
    this.known = next;
    this.regionsVersion++;
    return true;
  }

  get pin(): MapPin | null {
    return this.pinValue;
  }

  /** Confirmed area of the own character (null = none or no fix yet). */
  get area(): WorldGuideArea | null {
    return this.tracker.area;
  }

  /** First `town` area of the zone (its name labels the compass town marker). */
  get townArea(): WorldGuideArea | null {
    return this.zoneGuideValue.areas.find((area) => area.kind === 'town') ?? null;
  }

  /**
   * Switches to a zone (welcome): saves the previous fog, loads pin and fog of the new one and
   * resets the area tracker (the next fix announces its area at once). The same zone again
   * (scene loaded after `welcome`, reconnect) keeps everything, so the banner does not repeat.
   */
  setZone(zone: ZoneInfo, nowMs: number): void {
    if (this.zoneInfo?.id === zone.id) {
      this.zoneInfo = zone;
      return;
    }
    this.flush(nowMs);
    this.zoneInfo = zone;
    this.zoneGuideValue = zoneGuideOf(this.guide, zone.id);
    this.tracker.reset(this.zoneGuideValue.areas);
    const { cols, rows } = fogSize(zone.width, zone.depth);
    // M6.2 (§3.1): a grid stored for the 256 m valley is migrated to the 1024 m zone (same key).
    const stored = loadFogGrid(
      safeGet(this.storage, fogStorageKey(this.characterId, zone.id)),
      cols,
      rows,
    );
    this.fogGrid = stored?.fog ?? createFog(zone.width, zone.depth);
    this.fogDirty = stored?.migrated ?? false;
    this.lastFogSave = nowMs;
    this.fogVersion++;
    this.regions = null;
    this.updateRegions();
    this.pinValue = parsePin(safeGet(this.storage, pinStorageKey(this.characterId, zone.id)), {
      width: zone.width,
      depth: zone.depth,
    });
  }

  /** M4.15: the character stands somewhere else now: its area counts with the next fix. */
  relocated(): void {
    this.tracker.reset();
  }

  /** One nav tick: area tracking, fog reveal, throttled fog save. */
  tick(pose: { x: number; z: number } | null, nowMs: number): AreaUpdate<WorldGuideArea> {
    if (!this.zoneInfo || !pose) return { current: this.tracker.area, entered: null };
    const update = this.tracker.update(pose.x, pose.z, nowMs);
    if (this.fogGrid && revealAround(this.fogGrid, pose.x, pose.z, FOG_REVEAL_RADIUS_M) > 0) {
      this.fogDirty = true;
      this.fogVersion++;
    }
    if (this.fogDirty && nowMs - this.lastFogSave >= FOG_SAVE_INTERVAL_MS) this.saveFog(nowMs);
    return update;
  }

  /** Writes the fog now when it changed (leaving the world, zone change). */
  flush(nowMs: number): void {
    if (this.fogDirty) this.saveFog(nowMs);
  }

  /** Sets the pin of this character and zone (clamped into the zone). */
  setPin(x: number, z: number): MapPin | null {
    if (!this.zoneInfo || !Number.isFinite(x) || !Number.isFinite(z)) return null;
    const pin = clampToZone(x, z, this.zoneInfo.width, this.zoneInfo.depth);
    this.pinValue = pin;
    if (
      this.storage &&
      !safeSet(this.storage, pinStorageKey(this.characterId, this.zoneInfo.id), serializePin(pin))
    )
      this.storage = null;
    return pin;
  }

  clearPin(): void {
    if (!this.zoneInfo) return;
    this.pinValue = null;
    if (
      this.storage &&
      !safeRemove(this.storage, pinStorageKey(this.characterId, this.zoneInfo.id))
    )
      this.storage = null;
  }

  private saveFog(nowMs: number): void {
    this.lastFogSave = nowMs;
    this.fogDirty = false;
    if (!this.fogGrid || !this.zoneInfo || !this.storage) return;
    // A refused write (quota, private mode) switches to memory only, without telling the player.
    if (
      !safeSet(
        this.storage,
        fogStorageKey(this.characterId, this.zoneInfo.id),
        encodeFog(this.fogGrid),
      )
    )
      this.storage = null;
  }
}
