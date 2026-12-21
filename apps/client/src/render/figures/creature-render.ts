/**
 * Pure creature resolution (M4.3 §7.5): which procedural model draws a mob model id and whether a
 * GLB visual exists for it (`content/visuals/characters.yaml` `creatures`).
 */
import type { CreatureClip } from '@ronnage/content-schema';
import type { RenderCatalog } from '../assets/catalog';
import { creatureModelOf, type CreatureModel } from '../creatures';

export interface CreatureModelVisual {
  readonly assetId: string;
  /** Model height at mob scale 1 (m); the GLB is scaled to it. */
  readonly heightM: number;
  /** Picking / selection radius at mob scale 1 (m). */
  readonly radiusM: number;
  /** Extra rotation around +Y so the model faces +Z (radians). */
  readonly yawRad: number;
  /** Multiply the mob colour into the materials. */
  readonly tint: boolean;
  /** Logical clip -> clip name inside the model. */
  readonly clips: Readonly<Partial<Record<CreatureClip, string>>>;
}

export interface ResolvedCreature {
  /** The GLB visual, or null when the procedural model is the only look. */
  readonly visual: CreatureModelVisual | null;
  /** Procedural model (always: loading, errors, `models: false`). */
  readonly procedural: CreatureModel;
}

export function resolveCreature(catalog: RenderCatalog | null, model: string): ResolvedCreature {
  const procedural = creatureModelOf(model);
  const creatures = catalog?.visuals.characters.creatures;
  const entry =
    creatures && Object.hasOwn(creatures, model)
      ? creatures[model as keyof typeof creatures]
      : undefined;
  if (
    !entry?.asset ||
    entry.height_m === undefined ||
    entry.radius_m === undefined ||
    !catalog ||
    !Object.hasOwn(catalog.assets, entry.asset)
  ) {
    return { visual: null, procedural };
  }
  return {
    visual: {
      assetId: entry.asset,
      heightM: entry.height_m,
      radiusM: entry.radius_m,
      yawRad: (entry.yaw_deg * Math.PI) / 180,
      tint: entry.tint,
      clips: entry.clips ?? {},
    },
    procedural,
  };
}
