/**
 * M6.2 world atlas: vector ops for the props stored in the map (docs/milestones/M6.2.md §12.1),
 * drawn on top of the painted pixels once. Pure. Trees of the old valley become painted crowns,
 * buildings rotated boxes with a roof ridge and a soft drop shadow, walls and palisades stone or
 * wood strips, standing stones and ruins grey shapes, waterfalls white streaks. Signposts, reeds
 * and small rocks are noise at map scale and skipped; waystones are a live overlay (`atlas.ts`).
 */
import type { MapProp, PropModel, ZoneScene } from '@ronnage/content-schema';
import { brineAge } from '../../render/town/salt-works';
import { STRUCTURE_FILL, TREE_COLORS } from './atlas-palette';

export interface AtlasCrownOp {
  kind: 'crown';
  cx: number;
  cy: number;
  r: number;
  /** Base pigment `rgb(r g b)`. */
  color: string;
}

export interface AtlasBoxOp {
  kind: 'box';
  cx: number;
  cy: number;
  w: number;
  h: number;
  /** Canvas rotation (radians). */
  angle: number;
  fill: string;
  /** Draws a ridge line along the long axis (houses, tents). */
  ridge: boolean;
  /** Drop shadow length in px (0 = none). */
  shadow: number;
  round: boolean;
}

export type AtlasPropOp = AtlasCrownOp | AtlasBoxOp;

const rgb = (color: readonly [number, number, number]) =>
  `rgb(${Math.round(color[0])} ${Math.round(color[1])} ${Math.round(color[2])})`;

/** Footprints (m) used when a prop has no size (same reference values as `render/props.ts`). */
const FOOTPRINT: Readonly<Partial<Record<PropModel, { width: number; depth: number }>>> = {
  tree_pine: { width: 2.6, depth: 2.6 },
  tree_oak: { width: 3, depth: 3 },
  tree_birch: { width: 2.4, depth: 2.4 },
  tree_twisted: { width: 3.4, depth: 3.4 },
  tree_dead: { width: 2.4, depth: 2.4 },
  tree_giant: { width: 9, depth: 9 },
  bush: { width: 1.4, depth: 1.4 },
  rock_large: { width: 2.8, depth: 2.8 },
  house: { width: 10, depth: 8 },
  wall: { width: 4, depth: 1 },
  gate: { width: 8, depth: 1.4 },
  fence: { width: 4, depth: 0.2 },
  well: { width: 2.2, depth: 2.2 },
  bridge: { width: 13, depth: 6 },
  stall: { width: 3, depth: 2 },
  ruin_tower: { width: 6, depth: 6 },
  ruin_arch: { width: 6, depth: 1.6 },
  ruin_wall: { width: 4, depth: 1 },
  ruin_column: { width: 1.2, depth: 1.2 },
  statue_stag: { width: 3, depth: 1.6 },
  standing_stone: { width: 1.2, depth: 0.8 },
  dock: { width: 3, depth: 12 },
  fortress_tower: { width: 6, depth: 6 },
  fortress_wall: { width: 6, depth: 1.6 },
  palisade: { width: 4, depth: 0.5 },
  campfire: { width: 1.4, depth: 1.4 },
  tent: { width: 3.4, depth: 3 },
  waterfall: { width: 12, depth: 2 },
  salt_pan: { width: 11.5, depth: 12.5 },
  shipwreck: { width: 8, depth: 22 },
};

interface BoxStyle {
  fill: string;
  ridge?: boolean;
  shadow?: number;
  round?: boolean;
  /** Minimum thickness in px so thin walls stay visible. */
  min?: number;
}

const BOX_STYLE: Readonly<Partial<Record<PropModel, BoxStyle>>> = {
  bridge: { fill: STRUCTURE_FILL.wood, shadow: 1 },
  dock: { fill: STRUCTURE_FILL.wood, shadow: 1 },
  fence: { fill: STRUCTURE_FILL.wood, min: 1 },
  palisade: { fill: STRUCTURE_FILL.wood, shadow: 1.5, min: 1.5 },
  stall: { fill: STRUCTURE_FILL.canvas, shadow: 1.5 },
  tent: { fill: STRUCTURE_FILL.canvas, ridge: true, shadow: 2 },
  well: { fill: STRUCTURE_FILL.stone, round: true, shadow: 1.5 },
  house: { fill: STRUCTURE_FILL.roof, ridge: true, shadow: 3 },
  ruin_tower: { fill: STRUCTURE_FILL.ruin, round: true, shadow: 3 },
  ruin_arch: { fill: STRUCTURE_FILL.ruin, shadow: 2, min: 1.5 },
  ruin_wall: { fill: STRUCTURE_FILL.ruin, shadow: 2, min: 1.5 },
  ruin_column: { fill: STRUCTURE_FILL.ruin, round: true, shadow: 2, min: 2 },
  statue_stag: { fill: STRUCTURE_FILL.stone, shadow: 2, min: 2 },
  standing_stone: { fill: STRUCTURE_FILL.stone, round: true, shadow: 2, min: 2 },
  fortress_tower: { fill: STRUCTURE_FILL.stone, shadow: 4 },
  fortress_wall: { fill: STRUCTURE_FILL.stone, shadow: 3, min: 2 },
  wall: { fill: STRUCTURE_FILL.stone, shadow: 2, min: 1.5 },
  gate: { fill: STRUCTURE_FILL.stone, shadow: 2, min: 2 },
  campfire: { fill: '#ff9a3c', round: true, min: 2.5 },
  waterfall: { fill: '#f4fbff', min: 3 },
  salt_pan: { fill: '#8fb6b8' },
  shipwreck: { fill: '#6b5644', ridge: true, shadow: 2, round: true },
};

/** M6.4: the brine of a salt pan in its age (`salt-works.ts`): clear, milky, rose, crusted. */
const BRINE_FILLS = ['#5f9aa8', '#a3c4bf', '#d3a59b', '#efe9e2'] as const;
const fillOf = (prop: MapProp, style: BoxStyle): string =>
  prop.model === 'salt_pan'
    ? (BRINE_FILLS[Math.min(3, Math.floor(brineAge(prop) * 4.2))] ?? style.fill)
    : style.fill;

/** Draw order: low things first. */
const BOX_ORDER: readonly PropModel[] = [
  'salt_pan',
  'shipwreck',
  'bridge',
  'dock',
  'fence',
  'palisade',
  'stall',
  'tent',
  'well',
  'campfire',
  'ruin_wall',
  'ruin_arch',
  'ruin_column',
  'standing_stone',
  'statue_stag',
  'house',
  'ruin_tower',
  'wall',
  'gate',
  'fortress_wall',
  'fortress_tower',
  'waterfall',
];

const TREE_PIGMENT: Readonly<Partial<Record<PropModel, string>>> = {
  tree_pine: rgb(TREE_COLORS.valley),
  tree_oak: 'rgb(74 104 50)',
  tree_birch: 'rgb(122 146 82)',
  tree_twisted: rgb(TREE_COLORS.alder_wood),
  tree_dead: 'rgb(108 96 82)',
  tree_giant: rgb(TREE_COLORS.dusk_forest),
  bush: 'rgb(86 116 60)',
  rock_large: 'rgb(150 146 138)',
};

function footprint(prop: MapProp): { width: number; depth: number } {
  const fallback = FOOTPRINT[prop.model] ?? { width: 1, depth: 1 };
  return {
    width: (prop.width ?? fallback.width) * prop.scale,
    depth: (prop.depth ?? fallback.depth) * prop.scale,
  };
}

/** Vector ops of every drawable prop of `scene` at `pxPerM` (crowns first, then structures). */
export function atlasPropOps(scene: ZoneScene, pxPerM: number): AtlasPropOp[] {
  const ops: AtlasPropOp[] = [];
  for (const prop of scene.props) {
    const color = TREE_PIGMENT[prop.model];
    if (!color) continue;
    const { width, depth } = footprint(prop);
    const share = prop.model === 'rock_large' ? 0.42 : 0.5;
    ops.push({
      kind: 'crown',
      cx: prop.x * pxPerM,
      cy: prop.z * pxPerM,
      r: Math.max(1.2, Math.max(width, depth) * share * pxPerM),
      color,
    });
  }
  for (const model of BOX_ORDER) {
    const style = BOX_STYLE[model];
    if (!style) continue;
    for (const prop of scene.props) {
      if (prop.model !== model) continue;
      const { width, depth } = footprint(prop);
      const min = style.min ?? 1.5;
      ops.push({
        kind: 'box',
        cx: prop.x * pxPerM,
        cy: prop.z * pxPerM,
        w: Math.max(min, width * pxPerM),
        h: Math.max(min, depth * pxPerM),
        // three.js turns +Y by `rot` (x' = x cos + z sin); canvas rotate(a) turns the other way.
        angle: -prop.rot,
        fill: fillOf(prop, style),
        ridge: style.ridge ?? false,
        shadow: style.shadow ?? 0,
        round: style.round ?? false,
      });
    }
  }
  return ops;
}
