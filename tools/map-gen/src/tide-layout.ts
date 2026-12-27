/**
 * P1 (docs/milestones/T1.md §7.1): what stands on Odlivové mělčiny. The land itself: ./tide-shape, the painter: ./tide. Names of
 * places in comments are those of the zone content, whose points must equal the ones here (./tide.test.ts).
 */
import type { PropModel, PropStyle } from '@ronnage/content-schema';
import { rect, type Point, type Signpost } from './layout';

/** North of this line (m) the sea never falls dry. */
export const TIDE_Z0 = 1392;

/** `[model, x, z, rotationDeg, style]`, placed where nothing stands in its way. */
type Goods = readonly [
  model: PropModel,
  x: number,
  z: number,
  rotationDeg: number,
  style?: PropStyle,
];

/** Brodec: a mound with six houses round a trodden square; the mast of the bell stands south of it. */
export const BRODEC = {
  square: { x: 447, z: 1661, a: 15, b: 10 },
  /** Two posts of the bell: the client draws it (docs/milestones/T1.md §7.4). */
  mast: { x: 447, z: 1676, spread: 2.1, radius: 0.5 },
} as const;
/**
 * Its pier, as wide as those of Kotvín between the timber of its edges: with 2.5 m three of six walks by keys from the square missed it, with
 * 4 m still most of them. The middle (z 1656) and the last metre (`x1`) lie on height samples (every 4 m).
 */
export const BRODEC_PIER = {
  deck: rect(486, 1653, 508, 1659),
  /** Footing of the edges: closed, or one would walk where the ground already falls (m). */
  footing: 1,
  height: 0.55,
  /** From here on the ground lies at that height: first as a bank of sand, wider than the planks. */
  levelFrom: 488,
  /** The edges begin at the waterline: farther inland they would shut a corner of the beach, where keys get stuck. */
  edgesFrom: 492,
  bed: -2.4,
} as const;

/** `[x, z, rotationDeg, width, depth]` */
export const TIDE_HOUSES: readonly (readonly [number, number, number, number, number])[] = [
  [426, 1648, 60, 11, 8.5],
  [441, 1638, 0, 12, 9],
  [462, 1641, -20, 11, 8.5],
  [426, 1672, 100, 11, 8.5],
  [440, 1685, 180, 12, 9],
  [468, 1673, -75, 10, 8],
];
export const TIDE_SHEDS: readonly (readonly [number, number, number, number, number])[] = [
  [474, 1645.5, 90, 4, 3.5],
  [430, 1692, 180, 4, 3],
  [306, 1976, 180, 5, 3.5], // Konec světa
];
/** Where one can sit by a fire and look home. */
export const TIDE_FIRE: Point = { x: 316, z: 1977 };
export const TIDE_LAMPS: readonly Point[] = [
  { x: 438, z: 1652 },
  { x: 456, z: 1652 },
  { x: 440, z: 1669 },
  { x: 456, z: 1670 },
  { x: 484, z: 1651 },
  { x: 474, z: 1664 },
  { x: 300, z: 1978 },
  { x: 326, z: 1972 },
];
export const TIDE_GOODS: readonly Goods[] = [
  ['net_rack', 433, 1657, 70],
  ['net_rack', 461, 1660, 20],
  ['net_rack', 468, 1681, 0],
  ['clothes_line', 452, 1631, 10],
  ['clutter', 459, 1650, 0, 'crates'],
  ['clutter', 436, 1664, 90, 'barrels'],
  ['clutter', 481, 1664, 0, 'nets'],
  ['clutter', 441, 1650, 0, 'ropes'],
  ['bench', 452, 1668, 180],
  ['bench', 311, 1972, 180],
];

type BoatStyle = Extract<PropStyle, `boat_${string}`>;
/** Size of a boat and the half of it that is solid on the sand, across and along (m). A buoy is stepped over. */
export const BOAT_SIZES: Readonly<
  Record<
    BoatStyle,
    { width: number; depth: number; height: number; solid?: readonly [number, number] }
  >
> = {
  boat_small: { width: 2, depth: 5, height: 1.5, solid: [0.9, 2.2] },
  boat_sail: { width: 4, depth: 13, height: 12, solid: [1.8, 5.5] },
  boat_upturned: { width: 1.8, depth: 5, height: 1.2, solid: [1, 2.6] },
  boat_buoys: { width: 2, depth: 5, height: 1.5 },
};
/** The boat to Brodec: it waits beside the end of the western pier of Kotvín, across from `portals.boat_out`. */
export const FERRY: Point = { x: 465, z: 1436 };
/** `[x, z, rotationDeg, style]`: at high water they float, at low water they lie on the sand. */
export const TIDE_BOATS: readonly (readonly [number, number, number, BoatStyle])[] = [
  [FERRY.x, FERRY.z, 0, 'boat_small'],
  [501, 1648.5, 84, 'boat_sail'],
  [502, 1662, 95, 'boat_small'], // `portals.boat_home`
  [404, 1640, 50, 'boat_small'],
  [396, 1684, 126, 'boat_small'],
  [417, 1702, 12, 'boat_small'],
  [380, 1650, 23, 'boat_upturned'],
  // Lodní louka
  [196, 1784, 12, 'boat_upturned'],
  [214, 1808, 75, 'boat_upturned'],
  [225, 1790, 115, 'boat_small'],
  [160, 1786, 138, 'boat_upturned'],
  [266, 1820, 35, 'boat_small'],
  [190, 1808, 63, 'boat_small'],
  [222, 1770, 52, 'boat_upturned'],
  [352, 1580, 0, 'boat_buoys'],
  [300, 1738, 0, 'boat_buoys'],
  [476, 1800, 0, 'boat_buoys'],
  [250, 1700, 0, 'boat_buoys'],
];
/** Lodní louka: two hulls like the Bludice, `[x, z, rotationDeg]`. */
export const TIDE_HULLS: readonly (readonly [number, number, number])[] = [
  [206, 1830, 40],
  [146, 1802, -63],
];
/** The stone at the end of the chain: a slab the client draws (docs/milestones/T1.md §7.4). */
export const TIDE_STONE = { x: 346, z: 1938, radius: 1.3 } as const;

/** Must equal `waystones` and `respawn_points` of the zone (z ≥ 1536). */
export const TIDE_WAYSTONES = [
  { id: 'brodec', x: 450, z: 1657 },
  { id: 'cekarna', x: 334, z: 1977 },
] as const;
export const TIDE_RESPAWN_POINTS = [{ id: 'brodec', point: { x: 444, z: 1663 } }] as const;
export const TIDE_NPC_POINTS = {
  tide_keeper_cenek: { x: 441, z: 1673 },
  ferrywoman_hata: { x: 478, z: 1660.5 },
  sleepless_kaspar: { x: 338, z: 1948 },
} as const;
/** Ends of the two portals `boat_out` and `boat_home` = `arrive`. */
export const TIDE_ARRIVALS: readonly Point[] = [
  { x: 494, z: 1656 },
  { x: 471, z: 1431 },
];

/**
 * Where the find of a day lies = `zone.tide.finds.places`: every thirty metres on the sand of the ridge, 4 m beside the chain, once to the
 * left and once to the right. High water stands a hand deep there, so nobody has to wait for the ebb.
 */
export const TIDE_FIND_PLACES: readonly Point[] = [
  { x: 268, z: 1489.5 },
  { x: 287, z: 1514 },
  { x: 294, z: 1544 },
  { x: 317.5, z: 1564 },
  { x: 330.5, z: 1592.5 },
  { x: 357.5, z: 1608 },
  { x: 373, z: 1635 },
  { x: 400, z: 1651.5 },
  { x: 402, z: 1682 },
  { x: 407, z: 1712.5 },
  { x: 391.5, z: 1739.5 },
  { x: 387.5, z: 1770 },
  { x: 366, z: 1792.5 },
  { x: 357, z: 1822 },
  { x: 334.5, z: 1843.5 },
  { x: 326, z: 1873.5 },
];
/** The shelf they stand on afterwards = `zone.tide.finds.shelf`, its front to the south, and the half of it that is solid (m). */
export const TIDE_SHELF = { x: 434, z: 1666.5, solid: [1.3, 0.35] } as const;

/** At the root of the western pier of Kotvín, on the square of Brodec and at the first link beside the Bludice. Texts `sign.*` in cs.tide.yaml. */
export const TIDE_SIGNPOSTS: readonly Signpost[] = [
  {
    name: 'T1 western pier of Kotvín',
    at: { x: 470, z: 1406.5 },
    boards: [{ labelKey: 'sign.boat_to_brodec', toward: { x: 471, z: 1437 } }],
  },
  {
    name: 'T2 Brodec',
    at: { x: 462, z: 1655 },
    boards: [
      { labelKey: 'sign.boat_to_kotvin', toward: { x: 500, z: 1656 } },
      { labelKey: 'sign.to_world_end', toward: { x: 407, z: 1712 } },
      { labelKey: 'sign.to_long_spit', toward: { x: 380, z: 1684 } },
    ],
  },
  {
    name: 'T3 first link',
    at: { x: 254.5, z: 1440.5 },
    boards: [{ labelKey: 'sign.along_chain', toward: { x: 270, z: 1484 } }],
  },
];
