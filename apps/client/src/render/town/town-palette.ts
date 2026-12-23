/**
 * M6.3 town kit (docs/milestones/M6.3.md §6.1): the colours of Kotvín (sRGB). The town material shows
 * exactly these colours in daylight and lets the textures add their grain only, so the palette is
 * the one place that decides whether the town reads as one place.
 */

export interface RoofLook {
  readonly tint: number;
  readonly layer: 'tiles' | 'slate';
}

/** Fired clay in several ages: the voice of the town. */
const CLAY_ROOFS = [
  { tint: 0xb07560, layer: 'tiles' },
  { tint: 0x8b5f51, layer: 'tiles' },
  { tint: 0xbb8c6e, layer: 'tiles' },
  { tint: 0x9f6957, layer: 'tiles' },
  { tint: 0x7a5d50, layer: 'tiles' },
] as const satisfies readonly RoofLook[];
const SLATE_ROOFS = [
  { tint: 0x6d7f90, layer: 'slate' },
  { tint: 0x59606b, layer: 'slate' },
  { tint: 0x7f8a8c, layer: 'slate' },
] as const satisfies readonly RoofLook[];
const SHINGLE_ROOFS = [
  { tint: 0x776048, layer: 'slate' },
  { tint: 0x8d7a62, layer: 'slate' },
  { tint: 0x5f4f41, layer: 'slate' },
] as const satisfies readonly RoofLook[];
/** Red that the sun and the salt have bleached. */
const FADED_ROOFS = [
  { tint: 0xa98a80, layer: 'tiles' },
  { tint: 0x96665f, layer: 'tiles' },
] as const satisfies readonly RoofLook[];
/** Coverings with their share of the houses (sums to 1): seen from above no sea of one orange. */
export const ROOF_FAMILIES: readonly (readonly [share: number, looks: readonly RoofLook[]])[] = [
  [0.3, SLATE_ROOFS],
  [0.15, SHINGLE_ROOFS],
  [0.1, FADED_ROOFS],
  [0.45, CLAY_ROOFS],
];
export const ROOF_TINTS: readonly RoofLook[] = ROOF_FAMILIES.flatMap(([, looks]) => looks);

/** Lime washes of the plastered houses. */
export const PLASTER_TINTS = [
  0xece4d2, 0xdcbf82, 0xd19c82, 0xdcd6c6, 0xbac5ab, 0xafc0c6, 0xe3cfa6, 0xca8d6e,
] as const;
/** Infill of the timber frames: paler, so the frame reads. */
export const INFILL_TINTS = [0xede6d6, 0xe8dabd, 0xe2ddd0, 0xe8d3b8, 0xdce0d4, 0xe4cdb8] as const;
export const BRICK_TINTS = [0xab8674, 0x9c7768, 0xb5927c, 0x937568] as const;
export const STONE_TINTS = [0xa9a8a2, 0xb3afa5, 0x9fa1a2, 0xb8b2a4] as const;
/** Oiled, weathered and painted oak. */
export const BEAM_TINTS = [0x5f5142, 0x6d5f4e, 0x514840, 0x81735f, 0x75594b] as const;
/** Shutters and doors. */
export const PAINT_TINTS = [
  0x4f776d, 0x4a6e8c, 0x964c42, 0x6d7d50, 0xb4925a, 0x5f5c74, 0x7d9ba0,
] as const;
/** Awnings and flags. */
export const CLOTH_TINTS = [0xa8382f, 0x2f5f86, 0xc08a2f, 0x3f7a5c, 0x7a3b5e] as const;

export const WOOD = 0x7a5a3c;
export const WOOD_DARK = 0x4c382a;
export const WOOD_GREY = 0x8a7b68;
export const IRON = 0x34343a;
export const GOLD = 0xd9a441;
export const COPPER = 0x5f9483;
export const TRIM_STONE = 0xc9c4b8;
export const WALL_STONE = 0xacaca8;
export const DARK = 0x1d1a18;
/** Blossoms of the flower boxes. */
export const FLOWER_TINTS = [0xb5605a, 0xc995ab, 0xcfae68, 0xe4e0d2] as const;
export const LEAF = 0x5c7f36;
/** Kotvín's colours: deep sea blue with the golden anchor. */
export const TOWN_BLUE = 0x305a80;
/** The same blue for flags against the sky: lighter, or it reads as black from afar. */
export const FLAG_BLUE = 0x4f93cf;
export const FLAG_RED = 0xc8452f;
export const WHITEWASH = 0xeeeae0;
export const BEACON_RED = 0x8e2b26;
