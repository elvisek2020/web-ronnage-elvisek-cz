/**
 * M6.2 round 2 contact shadows (docs/milestones/M6.2.md §10.2): props were pasted on the terrain
 * without any contact darkening. A 1 m grid of ambient-occlusion amounts is baked once per scene
 * from the footprints of the standing props (houses, walls, stalls, palisades, tents, towers,
 * ruins, stones…): darkest at the footprint edge, fading out over `REACH_M`. The terrain tiles
 * multiply their vertex colours by it (`terrain-tiles.ts`), so it costs nothing at runtime.
 * Pure (tested).
 */
import type { MapProp, PropModel } from '@ronnage/content-schema';
import { propSize } from '../props';

/** Darkening at a footprint edge (share of the colour removed). */
export const CONTACT_DARKEN = 0.35;
/** Distance over which the darkening fades out beyond the footprint (m). */
export const CONTACT_REACH_M = 1.5;

/** Prop models that stand on the ground and darken it (vegetation is drawn by the scatter). */
const CONTACT_MODELS: ReadonlySet<PropModel> = new Set<PropModel>([
  'house',
  'wall',
  'gate',
  'stall',
  'well',
  'fence',
  'ruin_tower',
  'waystone',
  'tent',
  'palisade',
  'campfire',
  'standing_stone',
  'ruin_wall',
  'ruin_arch',
  'ruin_column',
  'statue_stag',
  'fortress_tower',
  'fortress_wall',
  'tree_giant',
  // M6.3 town kit and heavy small pieces.
  'town_house',
  'town_hall',
  'temple',
  'inn',
  'smithy',
  'warehouse',
  'shed',
  'windmill',
  'lighthouse',
  'town_wall',
  'town_gate',
  'round_tower',
  'fountain',
  'market_stall',
  'crane',
  'hay_stack',
  'wagon',
  'clutter',
  'planter',
  'hedge',
  'fame_totem',
]);

/** Contact amounts per ground cell (0–255 = 0–`CONTACT_DARKEN`), row-major. */
export interface ContactShadow {
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
  readonly amount: Uint8Array;
}

/** Bakes the contact grid of `props` over a `cols` × `rows` grid of `cellSize` m. Pure. */
export function bakeContactShadow(
  props: readonly MapProp[],
  cols: number,
  rows: number,
  cellSize: number,
): ContactShadow {
  const amount = new Uint8Array(cols * rows);
  for (const prop of props) {
    if (!CONTACT_MODELS.has(prop.model) && prop.style !== 'boat_upturned') continue;
    const size = propSize(prop);
    const hw = size.width / 2;
    const hd = size.depth / 2;
    const cos = Math.cos(prop.rot);
    const sin = Math.sin(prop.rot);
    const reach = Math.max(hw, hd) + CONTACT_REACH_M;
    const c0 = Math.max(0, Math.floor((prop.x - reach) / cellSize));
    const c1 = Math.min(cols - 1, Math.floor((prop.x + reach) / cellSize));
    const r0 = Math.max(0, Math.floor((prop.z - reach) / cellSize));
    const r1 = Math.min(rows - 1, Math.floor((prop.z + reach) / cellSize));
    for (let row = r0; row <= r1; row++) {
      for (let col = c0; col <= c1; col++) {
        const dx = (col + 0.5) * cellSize - prop.x;
        const dz = (row + 0.5) * cellSize - prop.z;
        // Into the prop's frame (rot about +y, like the prop placement).
        const lx = dx * cos - dz * sin;
        const lz = dx * sin + dz * cos;
        const ox = Math.max(Math.abs(lx) - hw, 0);
        const oz = Math.max(Math.abs(lz) - hd, 0);
        const outside = Math.hypot(ox, oz);
        if (outside >= CONTACT_REACH_M) continue;
        const t = 1 - outside / CONTACT_REACH_M;
        const value = Math.round(t * t * 255);
        const i = row * cols + col;
        if (value > (amount[i] as number)) amount[i] = value;
      }
    }
  }
  return { cols, rows, cellSize, amount };
}

/** Colour factor (1 = untouched) at ground cell (col, row). Pure. */
export function contactFactor(contact: ContactShadow | null, col: number, row: number): number {
  if (!contact || col < 0 || row < 0 || col >= contact.cols || row >= contact.rows) return 1;
  return 1 - ((contact.amount[row * contact.cols + col] as number) / 255) * CONTACT_DARKEN;
}
