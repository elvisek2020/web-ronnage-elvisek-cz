/**
 * M5 (docs/milestones/M5.md §10.1): one small inline SVG per `ITEM_ICONS` id, drawn here in code
 * from a few primitives (no asset files, nothing downloaded). 24 × 24 view box; outlines use
 * `currentColor` (the slot's text colour), fills are fixed tones so the icons read on the dark
 * panel. Built with `createElementNS` (presentation attributes, no inline style: CSP-safe).
 */
import { ITEM_ICONS, type ItemIcon } from '@ronnage/content-schema';
import { multiplyColors } from '../../render/figures/colors';

const SVG_NS = 'http://www.w3.org/2000/svg';

type Shape = readonly [tag: 'path' | 'rect' | 'circle' | 'ellipse', attrs: Record<string, string>];

const METAL = '#b9c0c7';
const DARK_METAL = '#7d858d';
const WOOD = '#9a6a3f';
const DARK_WOOD = '#6e4a2b';
const LEATHER = '#8a5a3a';
const CLOTH = '#7f8fa6';
const LINEN = '#cfc3a5';
const GOLD = '#d9b45a';
const RUNE = '#7fc4e8';

const p = (d: string, fill: string, extra: Record<string, string> = {}): Shape => [
  'path',
  { d, fill, ...extra },
];

/** The drawings (outline stroke is added to every shape unless it sets its own). */
const DRAWN = {
  sword: [
    p('M17.5 3.5 20.5 3.5 20.5 6.5 9 18 6 15Z', METAL),
    p('M5 13.5 10.5 19 9 20.5 3.5 15Z', GOLD),
    p('M5.5 18.5 3 21', 'none', { 'stroke-width': '2.2', 'stroke-linecap': 'round' }),
  ],
  cudgel: [
    p('M6 20 4 18 13 9 15 11Z', WOOD),
    p('M12 8.5C13 5 16.5 3 19 4.5 21 6 20 10 15.5 12Z', DARK_WOOD),
    ['circle', { cx: '16.5', cy: '7', r: '0.9', fill: LINEN }],
  ],
  mace: [
    p('M6 20 4 18 12.5 9.5 14.5 11.5Z', WOOD),
    ['circle', { cx: '16', cy: '8', r: '4.2', fill: DARK_METAL }],
    p('M16 2.5V4M21.5 8H20M16 13.5V12M10.5 8H12', 'none', {
      'stroke-width': '1.8',
      'stroke-linecap': 'round',
    }),
  ],
  staff: [
    p('M6.5 21 5 19.5 15 7 16.5 8.5Z', WOOD),
    ['circle', { cx: '17.5', cy: '5.5', r: '3', fill: RUNE }],
    p('M17.5 3.8V7.2M15.8 5.5H19.2', 'none', { stroke: '#ffffff', 'stroke-width': '1' }),
  ],
  shield: [
    p('M12 3 19.5 5.5V11C19.5 16 16 19.5 12 21 8 19.5 4.5 16 4.5 11V5.5Z', WOOD),
    p('M12 5.5V18.5M7 10H17', 'none', { stroke: DARK_METAL, 'stroke-width': '1.6' }),
  ],
  focus: [
    p('M12 2.5 18.5 9 12 21.5 5.5 9Z', LINEN),
    p('M12 7V16M9.5 10.5 12 13 14.5 10.5', 'none', { stroke: RUNE, 'stroke-width': '1.6' }),
  ],
  helmet: [
    p('M4 15C4 8.5 7.5 4.5 12 4.5S20 8.5 20 15V17H4Z', DARK_METAL),
    p('M12 4.5V12M4 15H20', 'none', { 'stroke-width': '1.4' }),
  ],
  hood: [
    // Peaked hood on a shoulder cape, a dark opening for the face (an open arch read as a horseshoe).
    p(
      'M12.8 2.5C8 3 5.4 7 5.4 12 5.4 14.4 4.6 16.4 3 18.4L5.6 21H18.4L21 18.4C19.4 16.4 18.6 14.4 18.6 12 18.6 7.4 16.6 4 12.8 2.5Z',
      CLOTH,
    ),
    p(
      'M12 7C9.4 7 8.1 9.4 8.1 12 8.1 14.8 9.7 17 12 17S15.9 14.8 15.9 12C15.9 9.4 14.6 7 12 7Z',
      '#1d232b',
    ),
    p('M12 17V21M7.6 15.8 6.4 21M16.4 15.8 17.6 21', 'none', { 'stroke-width': '1' }),
  ],
  chest_heavy: [
    p('M8 3.5H16L20.5 6.5 19 11 17.5 10.5V20.5H6.5V10.5L5 11 3.5 6.5Z', DARK_METAL),
    p('M8.5 9H15.5M8.5 12.5H15.5M8.5 16H15.5', 'none', { 'stroke-width': '1.1' }),
  ],
  chest_light: [
    p('M8 3.5H16L20.5 6.5 19 11 17.5 10.5V20.5H6.5V10.5L5 11 3.5 6.5Z', LEATHER),
    p('M12 4V20', 'none', {
      stroke: DARK_WOOD,
      'stroke-width': '1.3',
      'stroke-dasharray': '2 1.5',
    }),
  ],
  robe: [
    p('M8.5 3.5H15.5L19.5 7 18 10.5 16.5 10 19 21H5L7.5 10 6 10.5 4.5 7Z', CLOTH),
    p('M12 4V21', 'none', { stroke: RUNE, 'stroke-width': '1.3' }),
    ['circle', { cx: '12', cy: '14', r: '1.5', fill: RUNE }],
  ],
  gloves: [
    p(
      'M7 21V12L5.5 8.5C5 7 6.8 6.3 7.5 7.5L9 10V4.5C9 3.2 11 3.2 11 4.5V9.5V3.5C11 2.2 13 2.2 13 3.5V9.5V4.5C13 3.2 15 3.2 15 4.5V10V6.5C15 5.2 17 5.2 17 6.5V14C17 17 16 18.5 15.5 21Z',
      LEATHER,
    ),
  ],
  boots: [
    p('M7 3H13V13L19 15.5C20.5 16.2 20.5 18 20.5 19.5V21H5V13Z', LEATHER),
    p('M5 18.5H20.5', 'none', { 'stroke-width': '1.3' }),
  ],
  legs: [
    p('M6 3H18L19 21H14L12 9.5 10 21H5Z', CLOTH),
    p('M6 6H18', 'none', { stroke: DARK_WOOD, 'stroke-width': '1.4' }),
  ],
  potion_red: [
    p('M10 3H14V8L18 13C19.5 15.5 18 20.5 12 20.5S4.5 15.5 6 13L10 8Z', '#d1495b'),
    ['rect', { x: '9.5', y: '2', width: '5', height: '2.5', rx: '0.8', fill: WOOD }],
    p('M7.5 13.5H16.5', 'none', { stroke: '#ffffff', 'stroke-opacity': '0.5' }),
  ],
  potion_blue: [
    p('M10 3H14V8L18 13C19.5 15.5 18 20.5 12 20.5S4.5 15.5 6 13L10 8Z', '#4f7fe0'),
    ['rect', { x: '9.5', y: '2', width: '5', height: '2.5', rx: '0.8', fill: WOOD }],
    p('M7.5 13.5H16.5', 'none', { stroke: '#ffffff', 'stroke-opacity': '0.5' }),
  ],
  hide: [
    p('M6 4 9 6H15L18 4 19.5 8 17.5 11 19 16 16 20H8L5 16 6.5 11 4.5 8Z', LEATHER),
    p('M9 10 12 12.5 15 10', 'none', { stroke: DARK_WOOD, 'stroke-width': '1.2' }),
  ],
  fang: [
    p('M7 4C10 4 14 4 17 4 17 10 14.5 16 12 21 9.5 16 7 10 7 4Z', LINEN),
    p('M7 6.5H17', 'none', { 'stroke-width': '1.2' }),
  ],
  shell: [
    p('M12 3C17 3 20.5 7 20.5 12S17 20.5 12 20.5 3.5 17 3.5 12 7 3 12 3Z', '#6f8a5a'),
    p('M12 3V20.5M5 8.5 12 12 19 8.5M5 15.5 12 12 19 15.5', 'none', { 'stroke-width': '1.1' }),
  ],
  silk: [
    ['circle', { cx: '12', cy: '12', r: '8', fill: '#e6e2f2' }],
    p('M5 9.5C9 12 15 12 19 9.5M5 14.5C9 12 15 12 19 14.5M9 4.8C11 9 11 15 9 19.2', 'none', {
      stroke: '#9b94b8',
      'stroke-width': '1.1',
    }),
  ],
  bone: [
    p(
      'M6.5 4.5C8.2 3 10 4.7 9.5 6.5L17.5 14.5C19.3 14 21 15.8 19.5 17.5 21 19.2 18.8 21 17.5 19.5 15.8 21 14 19.2 14.5 17.5L6.5 9.5C4.7 10 3 8.2 4.5 6.5 3 4.8 5.2 3 6.5 4.5Z',
      LINEN,
    ),
  ],
  ore: [
    p('M4 15 7 7 13 4.5 19.5 8.5 20 16 13 20 6.5 19Z', '#6d6a72'),
    p('M9 10 11 12M14.5 9.5 15.5 13M10 16 12 15.5', 'none', {
      stroke: GOLD,
      'stroke-width': '1.8',
    }),
  ],
  herb: [
    p('M12 21V9', 'none', { stroke: '#4f8a3a', 'stroke-width': '1.8' }),
    p('M12 12C8 12 5.5 9 5.5 6 9.5 6 12 8.5 12 12Z', '#62c556'),
    p('M12 9.5C15.5 9.5 18.5 7 18.5 3.5 14.5 3.5 12 6 12 9.5Z', '#62c556'),
  ],
  gem: [
    p('M7 4H17L21 9.5 12 20.5 3 9.5Z', '#b06ae6'),
    p('M3 9.5H21M9 4 12 20.5 15 4', 'none', { 'stroke-width': '1.1' }),
  ],
  junk: [
    p('M5 10 8 5.5 12.5 7.5 17 5 19.5 10.5 17.5 17.5 11 20 5.5 16.5Z', '#8f8a80'),
    p('M9 11.5 12 13.5 15.5 11', 'none', { 'stroke-width': '1.2' }),
  ],
  bread: [
    p(
      'M3.5 13C3.5 8.5 7.5 6.5 12 6.5S20.5 8.5 20.5 13C20.5 16 18.5 17.5 12 17.5S3.5 16 3.5 13Z',
      WOOD,
    ),
    p('M8 8.5 9.5 12M12 8 13.5 11.5M16 8.5 17.5 12', 'none', {
      stroke: LINEN,
      'stroke-width': '1.4',
    }),
  ],
  tea: [
    p('M5 9.5H16V15C16 18 14 20 10.5 20S5 18 5 15Z', CLOTH),
    p('M16 11H18.5C20.5 11 20.5 15.5 18 15.5H16', 'none', { 'stroke-width': '1.5' }),
    p('M8.5 7C8.5 5.5 9.5 5.5 9.5 4M12 7C12 5.5 13 5.5 13 4', 'none', { 'stroke-width': '1.2' }),
  ],
  // Tail up on a string: the slant and the fin tell it from the loaf at slot size.
  fish: [
    p('M4 20.5C3.5 15 7 9.5 13.5 7.5L16.5 10.5C14.5 17 9.5 20.8 4 20.5Z', '#c98a3a'),
    p('M14.5 8.5 15.5 3 18 6 21 8.5 15.5 9.5Z', DARK_WOOD),
    p('M8.5 11.5C10.5 12 12 13.5 12.5 15.5M11 9.5C12.8 10 14 11.2 14.5 13', 'none', {
      stroke: LINEN,
      'stroke-width': '1.2',
    }),
    ['circle', { cx: '6.6', cy: '17.4', r: '0.9', fill: '#1d232b' }],
  ],
  // P2: a bleached branch with a stump of another one, worn round by the sea.
  driftwood: [
    p(
      'M3 17.5C5.5 14.5 8.5 14.8 11 12.6L10 7.5C10.8 6 12.6 6.2 13 7.6L14.2 10.4C16.4 9 17.6 6.4 20 5.6 21.6 6.2 21.6 8 20.4 9 17.6 11.4 16 15 12 16.8 9 18.2 6.6 18.4 4.4 20 2.8 20 2.2 18.6 3 17.5Z',
      '#b9a88c',
    ),
    p('M6 17.6C9 16.6 12 15.6 14.6 13M12 9.5 12.8 12M17 10.6 19 8.4', 'none', {
      stroke: DARK_WOOD,
      'stroke-width': '1.1',
    }),
  ],
  // P3: in the lower half of its shell.
  pearl: [
    p(
      'M2.8 13.5C4.5 19 8 21 12 21S19.5 19 21.2 13.5C18.5 15.4 15.5 16.2 12 16.2S5.5 15.4 2.8 13.5Z',
      '#7d8a96',
    ),
    p('M7 16.2 8.4 20M12 16.6V20.8M17 16.2 15.6 20', 'none', { 'stroke-width': '1.1' }),
    ['circle', { cx: '12', cy: '10.4', r: '5.6', fill: '#eef3f4' }],
    p('M9 9.4C9.4 7.8 10.6 6.9 12 6.8', 'none', { stroke: '#8fd3d6', 'stroke-width': '1.5' }),
  ],
  // V3: a grain of what a volcano dreamt: a dark crust with cracks that still glow.
  ember_grain: [
    [
      'circle',
      { cx: '12', cy: '12.4', r: '10', fill: '#ff8a2b', 'fill-opacity': '0.22', stroke: 'none' },
    ],
    p('M12 3.4 17.2 6.6 19.6 12.8 16.8 18.8 11 20.8 5.8 17.6 4.2 11.2 7.2 5.8Z', '#4a2415'),
    p('M12 6.6 15.8 9 17.2 13 15.2 16.8 11.2 18 7.8 15.8 6.8 11.6 8.8 8Z', '#ff8a2b'),
    p('M12 9.4 14.4 11.4 14.2 14 11.8 15.4 9.6 13.6 9.8 11Z', '#ffe9a8'),
    p('M12 3.4 12 6.6M19.6 12.8 17.2 13M5.8 17.6 7.8 15.8', 'none', {
      stroke: '#ffb765',
      'stroke-width': '1.2',
    }),
  ],
  // R2.2: rolled around itself, one torn end down.
  scarf: [
    p('M4 8C4 4.5 8 3 12 3S20 4.5 20 8 16 13 12 13 4 11.5 4 8Z', CLOTH),
    p('M8 8C8 6.5 10 6 12 6S16 6.5 16 8 14 9.8 12 9.8 8 9.5 8 8Z', DARK_METAL),
    p('M10 12.5 16.5 11.5 18.5 20 16.5 18.8 15 21 13.4 19 11.5 20.5Z', CLOTH),
  ],
} as const satisfies Partial<Record<ItemIcon, readonly Shape[]>>;

/**
 * Every icon id. The M6 shapes that only tell tiers apart reuse the nearest drawing: these vector
 * icons are the fallback of the painted ones, which are looked up by item id.
 */
export const ICON_SHAPES: Readonly<Record<ItemIcon, readonly Shape[]>> = {
  ...DRAWN,
  club: DRAWN.cudgel,
  axe: DRAWN.mace,
  hammer: DRAWN.mace,
  staff_leaf: DRAWN.staff,
  staff_rune: DRAWN.staff,
  shield_round: DRAWN.shield,
  shield_hide: DRAWN.shield,
  shield_crest: DRAWN.shield,
  focus_orb: DRAWN.focus,
  cap: DRAWN.hood,
  helm_full: DRAWN.helmet,
  hood_fur: DRAWN.hood,
  chest_quilt: DRAWN.chest_light,
  boots_fur: DRAWN.boots,
  legs_hide: DRAWN.legs,
  potion_red_big: DRAWN.potion_red,
  potion_blue_big: DRAWN.potion_blue,
  pelt: DRAWN.hide,
  fur: DRAWN.hide,
};

/** True for a known icon id. */
export function isItemIcon(value: string): value is ItemIcon {
  return (ITEM_ICONS as readonly string[]).includes(value);
}

/** The SVG of an icon id (`junk` for unknown ids), `aria-hidden` (the slot carries the name). */
export function itemIcon(id: string, className = 'item-icon', dye?: string): SVGSVGElement {
  const shapes = ICON_SHAPES[isItemIcon(id) ? id : 'junk'];
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const [tag, attrs] of shapes) {
    const node = document.createElementNS(SVG_NS, tag);
    node.setAttribute('stroke', 'currentColor');
    node.setAttribute('stroke-width', '1');
    node.setAttribute('stroke-linejoin', 'round');
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    const { fill } = attrs;
    // P2: the drawing of its kind in the colour of the thing (`item.dye`).
    if (dye !== undefined && fill?.startsWith('#'))
      node.setAttribute('fill', multiplyColors(fill, dye));
    svg.append(node);
  }
  return svg;
}

/** An empty paper-doll slot's silhouette icon (faint). */
export const EQUIP_SLOT_ICONS = {
  right_hand: 'sword',
  left_hand: 'shield',
  head: 'helmet',
  chest: 'chest_light',
  legs: 'legs',
  hands: 'gloves',
  feet: 'boots',
} as const satisfies Record<string, ItemIcon>;
