/**
 * M6.3 (docs/milestones/M6.3.md §6.1, §10.2, ADR 0053): interfaces between the world scene, the town
 * kit (W3, `town-layer.ts`) and light and life (W4, `town-life.ts`). FIXED CONTRACT of step C0: add
 * optional members only, through a REQUEST to the coordinator.
 *
 * The world scene builds one `TownContext` per zone map with town props and creates both parts from
 * it; it forwards quality, per-frame updates and disposal and adds `pendingWork()` of both to its own
 * (loading screen, photo mode). Neither writer edits `world-scene.ts`.
 */
import type { MapProp, WorldVisuals, ZoneScene } from '@ronnage/content-schema';
import type { DataArrayTexture, Group, Vector3 } from 'three';
import type { AssetRegistry } from '../assets/asset-registry';
import type { AtmosphereUniforms } from '../atmosphere';
import type { RenderQuality } from '../render-quality';

/** Edge of one town sector (m): the unit of merging, culling and level of detail. */
export const TOWN_SECTOR_M = 48;

/** One 48 m square of the town with the props whose centre lies in it (order of `scene.props`). */
export interface TownSector {
  /** Position in the sector grid; `sectors` is sorted by (`sz`, `sx`). */
  readonly sx: number;
  readonly sz: number;
  /** Centre of the square (m). */
  readonly x: number;
  readonly z: number;
  /** Props of `isTownKitProp` (drawn by the town layer). */
  readonly kit: readonly MapProp[];
  /** Props of `isTownSmallProp` (drawn by the town life part). */
  readonly small: readonly MapProp[];
}

export interface TownContext {
  readonly scene: ZoneScene;
  /** All sectors with town props of the zone (`planTownSectors`), shared by both parts. */
  readonly sectors: readonly TownSector[];
  /** Surface height (terrain or water), the same as for every other prop. */
  heightAt(x: number, z: number): number;
  /** Water level (m) at a point, NaN on dry land (boats float on it). */
  waterLevelAt(x: number, z: number): number;
  /** Shared by reference: `uTime`, `uWind`, `uNightLights`, `uWetness`, … never copy them. */
  readonly uniforms: AtmosphereUniforms;
  /** Shipped world assets; null = procedural only (tests, bundles without assets). */
  readonly assets: { readonly registry: AssetRegistry; readonly visuals: WorldVisuals } | null;
  /** M6.3: everybody who stands in the town; stalls without a seller are covered. Absent = all open. */
  readonly people?: readonly { readonly x: number; readonly z: number }[];
  /** Those of `people` whom `low` draws too (the townsfolk without names are only for the other presets). */
  readonly residents?: readonly { readonly x: number; readonly z: number }[];
  /** M6.3: the buildings that fade (`building-fade.ts`), shared by the kit and the things on its walls. */
  readonly fade?: TownFade;
  /** H1: the texture array of the town kit, made by the town layer; the castle is built of the same stone. */
  readonly layers?: { value: DataArrayTexture | null };
}

/** x = building id (`planTownBuildings`, 0 = free slot), y = fade 0–1, z = height of its cut (m, 0 = nothing stays). */
export interface TownFade {
  readonly value: Vector3[];
}

/** One part of the town scene. */
export interface TownPart {
  readonly group: Group;
  setQuality(quality: RenderQuality): void;
  /** Every frame: camera position and the point it follows. Must not allocate. */
  updateView(camera: Vector3, focus: Vector3): void;
  /** Jobs still to do before the part is complete around the focus (0 = nothing pops in later). */
  pendingWork(): number;
  dispose(): void;
}

export type CreateTownPart = (context: TownContext) => TownPart;

/**
 * The foot of a faded building stays whole up to this height above the ground (m), so the street
 * stays readable. Knee-high, not head-high: with a flat camera a 2.4 m wall hides the character too.
 */
export const TOWN_CUT_M = 0.75;
/** A gate is a landmark: its towers and piers stay up to here while they hide nobody (m). */
export const TOWN_GATE_CUT_M = 3.2;

/** `low` = flat vertex colours, `medium` = 256 px layers and lite effects, `high` = everything. */
export type TownDetail = 'low' | 'medium' | 'high';

/** Town detail of a quality preset (no own `RenderQuality` field: it follows the existing ones). */
export function townDetailOf(
  quality: Pick<RenderQuality, 'terrain' | 'propModels' | 'postProcessing'>,
): TownDetail {
  if (quality.terrain === 'flat' || !quality.propModels) return 'low';
  return quality.postProcessing === 'full' ? 'high' : 'medium';
}
