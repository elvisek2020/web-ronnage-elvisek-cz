/**
 * M6.3 (docs/milestones/M6.3.md §6.3): the points of the town kit (W3) light and life hang things
 * on: chimney tops for the smoke, the forge, the lantern room of the lighthouse. Pure.
 *
 * Chimneys are found, not repeated: the cheap far geometry of a building is written once and its
 * highest little cluster of vertices is the mouth of a stack. So the smoke stays on the chimneys
 * whatever the kit does with them; a roof without one (its highest points form a long ridge) is
 * passed over.
 */
import type { MapProp } from '@ronnage/content-schema';
import { propSize } from '../props';
import { buildTownBuilding } from './building-kit';
import { KitWriter, toGeometry } from './kit-writer';
import type { SmokeSource } from './smoke';
import { lighthouseLanternY } from './special-buildings';
import { townHash } from './town-models';
import { planTownBuildings, type TownBuildingPlan } from './town-plan';
import type { TownSector } from './types';

export interface Emitter {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Houses with smoke over the roof besides the inn and the forge (§6.3: about fourteen). */
const SMOKING_HOUSES = 11;
/** Vertices this close to the highest one belong to the same stack (m). */
const TOP_BAND_M = 0.3;
/** A chimney is narrower than this (m), a ridge is longer. */
const STACK_MAX_M = 1.9;

/** Lantern of the lighthouse (world), null without one. */
export function beaconLamp(
  sectors: readonly TownSector[],
  heightAt: (x: number, z: number) => number,
): Emitter | null {
  const prop = sectors.flatMap((sector) => sector.kit).find((p) => p.model === 'lighthouse');
  if (!prop) return null;
  return { x: prop.x, y: heightAt(prop.x, prop.z) + lighthouseLanternY(prop), z: prop.z };
}

/** Mouth of the tallest chimney of a building (world), null without a chimney. */
export function chimneyTop(plan: TownBuildingPlan, groundY: number): Emitter | null {
  const w = new KitWriter();
  buildTownBuilding(
    { plan, w, moving: null, far: true, foundation: 0, waterDrop: 0 },
    { y: groundY, foundation: 0 },
  );
  const geometry = toGeometry(w);
  if (!geometry) return null;
  const position = geometry.getAttribute('position');
  let top = -Infinity;
  for (let i = 0; i < position.count; i++) top = Math.max(top, position.getY(i));
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (let i = 0; i < position.count; i++) {
    if (position.getY(i) < top - TOP_BAND_M) continue;
    x0 = Math.min(x0, position.getX(i));
    x1 = Math.max(x1, position.getX(i));
    z0 = Math.min(z0, position.getZ(i));
    z1 = Math.max(z1, position.getZ(i));
  }
  geometry.dispose();
  if (x1 - x0 > STACK_MAX_M || z1 - z0 > STACK_MAX_M) return null;
  return { x: (x0 + x1) / 2, y: top + 0.35, z: (z0 + z1) / 2 };
}

/** The hearth of the smithy in local space: under the porch, a little left of the door. */
export function forgeHearth(prop: MapProp): Emitter {
  const { width, depth } = propSize(prop);
  return { x: -width * 0.21, y: 1.25, z: depth / 2 - 2.9 };
}

export function smokeSources(
  sectors: readonly TownSector[],
  heightAt: (x: number, z: number) => number,
): SmokeSource[] {
  const plans = planTownBuildings(sectors);
  const kit = sectors.flatMap((sector) => sector.kit);
  const stack = (prop: MapProp): Emitter | null => {
    const plan = plans.get(prop);
    return plan ? chimneyTop(plan, heightAt(prop.x, prop.z)) : null;
  };
  const out: SmokeSource[] = [];
  const houses = kit
    // A turret or a watch tower would be taken for the stack.
    .filter((prop) => prop.model === 'town_house' && plans.get(prop)?.role === 'house')
    .sort((a, b) => townHash(a, 81) - townHash(b, 81));
  for (const prop of houses) {
    if (out.length >= SMOKING_HOUSES) break;
    const top = stack(prop);
    if (top) out.push({ ...top, kind: 'chimney' });
  }
  for (const prop of kit) {
    if (prop.model !== 'inn' && prop.model !== 'smithy') continue;
    const forge = prop.model === 'smithy';
    const top = stack(prop);
    if (top) out.push({ ...top, kind: forge ? 'forge' : 'chimney' });
    if (!forge) continue;
    const hearth = forgeHearth(prop);
    const cos = Math.cos(prop.rot);
    const sin = Math.sin(prop.rot);
    out.push({
      x: prop.x + hearth.x * cos + hearth.z * sin,
      y: heightAt(prop.x, prop.z) + hearth.y,
      z: prop.z - hearth.x * sin + hearth.z * cos,
      kind: 'sparks',
    });
  }
  return out;
}
