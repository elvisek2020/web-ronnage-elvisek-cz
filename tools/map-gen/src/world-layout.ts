/**
 * M6.2 "Větší svět" layout of `zone.greenhollow` ("Lipovské pomezí", 1024 × 1024 m): regions,
 * ridges and passes, rivers, the lake, roads, settlements, landmarks, waystones, respawn points,
 * mob areas and signposts outside the old valley window (0–256 m, ./layout.ts, byte-identical).
 *
 * Binding sources: docs/milestones/M6.2.md §3 (engineering spec, wins) and
 * docs/world/greenhollow-world.md (bible, §3–§7). content/zones/greenhollow.yaml, the E2E `world`
 * scenario and the sim-runner routes rely on these coordinates: change them together.
 * Metres; x grows east, z grows south. A `Rect` covers [x0, x1) × [z0, z1).
 */
import type { Biome } from '@ronnage/content-schema';
import { rect, type Point, type Rect } from './layout';
import { PASS_ROADS_NORTH } from './pass-roads';

export const WORLD_SIZE_M = 1024;
/** The M4–M5.1 map window: drawn exactly as before (exceptions: M6.2 §3.1). */
export const VALLEY: Rect = rect(0, 0, 256, 256);

// --- regions (biomes) -------------------------------------------------------------------------------

export interface Region {
  id: Biome;
  rect: Rect;
  levels: readonly [number, number];
}

/**
 * Region rects (M6.2 §3.8). Some rects overlap at their borders; `BIOME_PRIORITY` decides the
 * biome there and the zone YAML lists the regions in the same order (first match wins).
 */
export const REGIONS: readonly Region[] = [
  { id: 'valley', rect: rect(0, 0, 256, 256), levels: [1, 6] },
  { id: 'glades', rect: rect(272, 0, 560, 272), levels: [5, 8] },
  { id: 'heath', rect: rect(0, 272, 300, 450), levels: [5, 8] },
  { id: 'lake', rect: rect(300, 272, 700, 620), levels: [8, 11] },
  { id: 'marsh', rect: rect(0, 450, 340, 760), levels: [8, 11] },
  { id: 'dusk_forest', rect: rect(576, 0, 1024, 300), levels: [10, 14] },
  { id: 'alder_wood', rect: rect(0, 760, 340, 1024), levels: [11, 14] },
  { id: 'highland', rect: rect(700, 300, 1024, 640), levels: [12, 16] },
  { id: 'barrow_vale', rect: rect(340, 620, 640, 1024), levels: [13, 16] },
  { id: 'ash_waste', rect: rect(640, 640, 1024, 1024), levels: [16, 20] },
];

/** Which region wins where rects overlap (lake last: its rect overlaps marsh and dusk forest). */
export const BIOME_PRIORITY: readonly Biome[] = [
  'valley',
  'glades',
  'heath',
  'marsh',
  'dusk_forest',
  'alder_wood',
  'highland',
  'barrow_vale',
  'ash_waste',
  'lake',
];

export const regionOf = (id: Biome): Region => {
  const region = REGIONS.find((entry) => entry.id === id);
  if (!region) throw new Error(`unknown region ${id}`);
  return region;
};

// --- ridges and passes -----------------------------------------------------------------------------

/** A straight ridge band (blocked rock) with walkable pass gaps (M6.2 §3.8, bible §7). */
export interface Ridge {
  name: string;
  /** `x`: the band spans x in [from, to) and runs along z; `z`: spans z, runs along x. */
  axis: 'x' | 'z';
  from: number;
  to: number;
  /** Extent along the ridge. */
  along: readonly [number, number];
  /** Walkable gaps (along-coordinate ranges), cut at road level. */
  passes: readonly (readonly [number, number])[];
  /** Crest height range (m above the surrounding terrain). */
  crest: readonly [number, number];
}

export const RIDGES: readonly Ridge[] = [
  {
    name: 'Úžlabinský val',
    axis: 'x',
    from: 256,
    to: 272,
    along: [0, 272],
    passes: [
      [56, 72], // Lesní průsek
      [112, 152], // Lipová brána
    ],
    crest: [18, 30],
  },
  {
    name: 'Lipový práh',
    axis: 'z',
    from: 256,
    to: 272,
    along: [0, 272],
    passes: [[96, 152]], // Potoční soutěska
    crest: [15, 25],
  },
  {
    name: 'Jelení hřbet',
    axis: 'x',
    from: 560,
    to: 576,
    along: [0, 300],
    passes: [[120, 160]], // Smolná brána
    crest: [20, 32],
  },
];

/** Highland massifs (blocked, snow above SNOW_LINE_M), rounded inside their rects. */
export const MASSIFS: readonly { rect: Rect; peak: number }[] = [
  { rect: rect(880, 330, 1008, 450), peak: 140 },
  { rect: rect(900, 490, 1008, 580), peak: 115 },
];
export const SNOW_LINE_M = 90;

/**
 * Walkable openings inside the north massif: the "Kamenná kotlina" bowl of the colossus
 * (highland_boss) with its access from the plateau, and the ledge path up to Orlí římsa.
 */
export const MASSIF_BOWL = { x: 944, z: 398, rx: 34, rz: 26 } as const;
export const MASSIF_TRAILS: readonly (readonly Point[])[] = [
  // Plateau -> bowl (west opening).
  [
    { x: 862, z: 398 },
    { x: 890, z: 400 },
    { x: 916, z: 398 },
  ],
  // Bowl -> Orlí římsa (climbs along the inner face to the east edge).
  [
    { x: 966, z: 384 },
    { x: 984, z: 366 },
    { x: 998, z: 352 },
  ],
];
export const EAGLE_LEDGE_POINT: Point = { x: 1000, z: 350 };

/** Černá Hláska: a mesa 40 m above its foot with the ruined watchtower on top. */
export const BLACK_WATCH = { x: 746, z: 600, topRadius: 17, footRadius: 26, rise: 40 } as const;

/** Popelný kotel: crater with a walkable ember floor and a gap (Kotelní průrva) from the NW. */
export const CAULDRON = {
  x: 900,
  z: 900,
  floorRadius: 38,
  rimInner: 42,
  rimCrest: 52,
  rimOuter: 70,
  floor: 12,
  rimRise: 45,
  /** Unit vector from the centre towards the gap (towards (870, 840)). */
  gap: { x: -0.4472136, z: -0.8944272 },
  gapHalfWidth: 8,
} as const;

/** World rim (outer band, blocked, rises to the client's mountain ring), outside the valley. */
export const RIM = { minWidth: 16, maxWidth: 30, rise: [30, 60] as const } as const;

// --- water ------------------------------------------------------------------------------------------

/**
 * Lesklé jezero: ellipse 220 × 160 m (M6.2 §3.8). M4.17: the land meets the water at exactly `shore` all round
 * (./waters), so the client's surface (0.15 m under the lowest bank) is one even plane at `surface`.
 */
export const LAKE = { x: 520, z: 460, rx: 110, rz: 80, surface: -0.9, shore: -0.75 } as const;

export interface River {
  id: string;
  /** Downstream order. */
  points: readonly Point[];
  /** Half width of the water at the first and the last point (m). */
  halfWidth: readonly [number, number];
  /** Upper course between mountains (m): its banks blend into the land over a shorter way. */
  gorgeM: number;
}

export const RIVERS: readonly River[] = [
  {
    // Lipovka: the valley stream (x ≈ 120 at z = 256) -> Potoční soutěska -> lake (412, 462).
    id: 'lipovka',
    points: [
      { x: 120, z: 255 },
      { x: 123, z: 272 },
      { x: 132, z: 300 },
      { x: 142, z: 322 },
      { x: 180, z: 356 },
      { x: 222, z: 386 },
      { x: 280, z: 412 },
      { x: 332, z: 431 },
      { x: 372, z: 446 },
      { x: 416, z: 463 },
    ],
    halfWidth: [2, 4],
    gorgeM: 30,
  },
  {
    // Bystřina: Bílá stužka pool -> gorge between the massifs -> lake (628, 460).
    id: 'bystrina',
    points: [
      { x: 962, z: 470 },
      { x: 930, z: 468 },
      { x: 890, z: 470 },
      { x: 850, z: 466 },
      { x: 812, z: 470 },
      { x: 790, z: 470 },
      { x: 760, z: 466 },
      { x: 720, z: 462 },
      { x: 680, z: 458 },
      { x: 626, z: 460 },
    ],
    halfWidth: [3, 5],
    gorgeM: 170,
  },
  {
    // Mlžná: lake outlet (452, 522) -> marsh -> west edge (0, 790).
    id: 'mlzna',
    points: [
      { x: 450, z: 520 },
      { x: 400, z: 562 },
      { x: 340, z: 600 },
      { x: 270, z: 640 },
      { x: 200, z: 680 },
      { x: 120, z: 728 },
      { x: 60, z: 762 },
      { x: 0, z: 790 },
    ],
    halfWidth: [3, 6],
    gorgeM: 0,
  },
];

/** Marsh pools (water, blocked): ellipses inside the Mlžná blata, away from the causeway. */
export const MARSH_POOL_SEED_TAG = 'marsh-pools';
/** Pool around the drowned chapel and the waterfall pool of Bílá stužka. */
export const CHAPEL_POOL = { x: 108, z: 560, rx: 15, rz: 12 } as const;
export const CHAPEL_ISLAND = { x: 116, z: 561, r: 4 } as const;
export const RIBBON_POOL = { x: 970, z: 470, rx: 11, rz: 9 } as const;
/**
 * The islet: level (`height`) within `top` m, down to the level of the shore line at `beach`, flat to `r`, then
 * bed; land up to `land` m.
 */
export const STAG_ISLE = {
  x: 540,
  z: 456,
  r: 10.4,
  land: 9.5,
  beach: 8.6,
  top: 4.6,
  height: 0,
} as const;

/** Piers of Rákosná (centre lines) and their height in the field: 0.35 m over the water. */
export const PIERS = [
  { a: { x: 428, z: 410 }, b: { x: 450, z: 410 }, height: -0.55 },
  { a: { x: 414, z: 426 }, b: { x: 436, z: 427 }, height: -0.55 },
] as const;

// --- roads and trails -------------------------------------------------------------------------------

/** How a road crosses water: `bridge` (default), `ford`, or `boardwalk` (whole road in marsh). */
export type Crossing = 'bridge' | 'ford' | 'boardwalk';

export interface Road {
  id: string;
  points: readonly Point[];
  /** Ground over water cells on the road. */
  crossing: Crossing;
  /** Ground of the road band (marsh causeway = boardwalk). */
  surface: 'dirt' | 'boardwalk';
  /** Width of the terrain cut beside the road (m); small in the crater gap. */
  cutM?: number;
  /** M6.4: highest level (m) at the end of the road, where it leaves the old land for the coast. */
  exit?: number;
}

/** Road half width (4.5 m dirt band, bible: 4 m; see docs/maps.md). */
export const ROAD_HALF_WIDTH_M = 2.25;
/** M6.4: reach of the cut of a pass road in the old land (m). */
export const PASS_CUT_M = 40;
/** Roads within this distance of a settlement rect are cobble. */
export const COBBLE_NEAR_TOWN_M = 40;

export const ROADS: readonly Road[] = [
  {
    // Stará kupecká cesta, valley part: crossroads -> Lipová brána (M6.2 §3.1 extension 2).
    id: 'trade_valley',
    points: [
      { x: 150, z: 136 },
      { x: 200, z: 136 },
      { x: 256, z: 136 },
    ],
    crossing: 'bridge',
    surface: 'dirt',
  },
  {
    // Stará kupecká cesta: Lipová brána -> Smolná huť -> Smolná brána -> Hvozd -> serpentines
    // -> Sedlo (north gate).
    id: 'trade_east',
    points: [
      { x: 256, z: 136 },
      { x: 300, z: 134 },
      { x: 360, z: 128 },
      { x: 420, z: 130 },
      { x: 456, z: 131 },
      { x: 486, z: 132 },
      { x: 530, z: 138 },
      { x: 568, z: 140 },
      { x: 612, z: 150 },
      { x: 660, z: 158 },
      { x: 702, z: 162 },
      { x: 726, z: 186 },
      { x: 746, z: 222 },
      { x: 760, z: 258 },
      { x: 744, z: 290 },
      { x: 768, z: 322 },
      { x: 788, z: 360 },
      { x: 792, z: 400 },
    ],
    crossing: 'bridge',
    surface: 'dirt',
  },
  {
    // Stará kupecká cesta south: Sedlo (south gate) -> Kamenný most -> Pobořená brána -> Tábor.
    id: 'trade_south',
    points: [
      { x: 792, z: 400 },
      { x: 792, z: 432 },
      { x: 791, z: 452 },
      { x: 790, z: 470 },
      { x: 792, z: 492 },
      { x: 806, z: 522 },
      { x: 830, z: 566 },
      { x: 850, z: 600 },
      { x: 850, z: 648 },
      { x: 838, z: 698 },
      { x: 830, z: 724 },
    ],
    crossing: 'bridge',
    surface: 'dirt',
  },
  {
    // Lesní průsek: Kotlina clearing -> (256, 64) -> Smolná huť (west gate).
    id: 'forest_cut',
    points: [
      { x: 190, z: 60 },
      { x: 224, z: 62 },
      { x: 256, z: 64 },
      { x: 300, z: 72 },
      { x: 362, z: 90 },
      { x: 420, z: 108 },
      { x: 456, z: 116 },
    ],
    crossing: 'bridge',
    surface: 'dirt',
  },
  {
    // Lipovská stezka: town gate along the west bank of the stream -> Potoční soutěska ->
    // Vřesový můstek -> Návrší -> Rákosná (west gate).
    id: 'linden_trail',
    points: [
      { x: 100, z: 140 },
      { x: 108, z: 160 },
      { x: 110, z: 185 },
      { x: 104, z: 210 },
      { x: 102, z: 232 },
      { x: 108, z: 256 },
      { x: 113, z: 272 },
      { x: 120, z: 286 },
      { x: 140, z: 296 },
      { x: 172, z: 302 },
      { x: 204, z: 304 },
      { x: 240, z: 318 },
      { x: 290, z: 344 },
      { x: 340, z: 374 },
      { x: 370, z: 400 },
    ],
    crossing: 'bridge',
    surface: 'dirt',
  },
  {
    // Blatní hať, heath part: Návrší -> Lipovský most -> marsh edge.
    id: 'marsh_path',
    points: [
      { x: 172, z: 302 },
      { x: 174, z: 330 },
      { x: 172, z: 352 },
      { x: 165, z: 384 },
      { x: 160, z: 420 },
      { x: 158, z: 448 },
    ],
    crossing: 'bridge',
    surface: 'dirt',
  },
  {
    // Blatní hať: plank causeway over the marsh -> Blata.
    id: 'marsh_causeway',
    points: [
      { x: 158, z: 448 },
      { x: 154, z: 488 },
      { x: 147, z: 528 },
      { x: 150, z: 566 },
      { x: 158, z: 592 },
      { x: 160, z: 612 },
    ],
    crossing: 'boardwalk',
    surface: 'boardwalk',
  },
  {
    // Spur of the causeway to the drowned chapel island.
    id: 'chapel_spur',
    points: [
      { x: 149, z: 561 },
      { x: 132, z: 561 },
      { x: 119, z: 561 },
    ],
    crossing: 'boardwalk',
    surface: 'boardwalk',
  },
  {
    // Olšová stezka: Blata -> Olšový brod (ford over the Mlžná) -> Liščí doupě.
    id: 'alder_trail',
    points: [
      { x: 160, z: 612 },
      { x: 150, z: 640 },
      { x: 138, z: 672 },
      { x: 126, z: 704 },
      { x: 120, z: 730 },
      { x: 112, z: 760 },
      { x: 92, z: 800 },
      { x: 72, z: 840 },
      { x: 56, z: 876 },
      { x: 50, z: 892 },
    ],
    crossing: 'ford',
    surface: 'dirt',
  },
  {
    // Pobřežní cesta: Rákosná (north gate) -> north shore -> Sedlo (west gate).
    id: 'shore_road',
    points: [
      { x: 390, z: 380 },
      { x: 420, z: 368 },
      { x: 470, z: 362 },
      { x: 520, z: 360 },
      { x: 580, z: 370 },
      { x: 640, z: 390 },
      { x: 700, z: 404 },
      { x: 742, z: 412 },
      { x: 776, z: 416 },
      { x: 792, z: 416 },
    ],
    crossing: 'bridge',
    surface: 'dirt',
  },
  {
    // Mohylová cesta: Rákosná (south gate) -> bridge over the Lipovka -> Rákosný most over the
    // Mlžná -> Rákosná jih -> Kamenný kruh -> Mohyly -> Tábor (west gate).
    id: 'barrow_road',
    points: [
      { x: 392, z: 420 },
      { x: 396, z: 440 },
      { x: 401, z: 466 },
      { x: 410, z: 492 },
      { x: 426, z: 516 },
      { x: 442, z: 538 },
      { x: 458, z: 560 },
      { x: 469, z: 580 },
      { x: 471, z: 606 },
      { x: 472, z: 660 },
      { x: 458, z: 700 },
      { x: 458, z: 740 },
      { x: 466, z: 766 },
      { x: 520, z: 778 },
      { x: 580, z: 790 },
      { x: 640, z: 800 },
      { x: 700, z: 800 },
      { x: 760, z: 790 },
      { x: 794, z: 760 },
      { x: 814, z: 742 },
    ],
    crossing: 'bridge',
    surface: 'dirt',
  },
  {
    // Kotelní stezka: Tábor (south gate) -> towards the crater gap.
    id: 'cauldron_road',
    points: [
      { x: 838, z: 756 },
      { x: 843, z: 778 },
      { x: 856, z: 810 },
      { x: 870, z: 840 },
    ],
    crossing: 'bridge',
    surface: 'dirt',
  },
  // M6.4: through Hraniční vrchy to the coast. A short cut: the land around them stays as it was.
  ...PASS_ROADS_NORTH.map((road): Road => ({
    ...road,
    crossing: 'bridge',
    surface: 'dirt',
    cutM: PASS_CUT_M,
  })),
];

/**
 * Trails: walkable corridors without a road band (the ground stays natural). Carved through
 * rims and massifs and over the lake (hidden stone ford to the stag islet).
 */
export interface Trail {
  id: string;
  points: readonly Point[];
  /** Half width of the walkable corridor (m). */
  halfWidth: number;
  /** Fixed height of the corridor (m); absent = grade-limited profile of the terrain. */
  height?: number;
  /** Ground painted over blocked water on the corridor. */
  overWater?: 'ford';
  /** Carve a grade-limited bed into the terrain (default true). */
  carve?: boolean;
  /** Ground of the corridor on land (default `sand`: a gravel path). */
  ground?: 'ash';
}

/**
 * Kamenná lávka: from the north-east shore onto the stag islet, on stones a hand under the water (the client
 * lays the slabs); two markers stand beside each end.
 */
export const STAG_FORD = {
  id: 'stag_ford',
  points: [
    { x: 608, z: 402 },
    { x: 596, z: 412 },
    { x: 572, z: 430 },
    { x: 546, z: 453 },
  ],
  halfWidth: 1.75,
  height: -1.2,
  overWater: 'ford',
  // Its bed belongs to the lake (./waters): a cut of its own drowned half of the islet.
  carve: false,
} as const satisfies Trail;

/**
 * M4.18: slabs over the rivers where open land had no crossing for hundreds of metres: over the Lipovka on the way from
 * Návrší to the southern heather and near the lake, over the Mlžná twice. Only water and its verge are painted: neither the land nor the brook is bent
 * for them (they are no `TRAILS`), and the woods beside them stay as they are.
 */
export const RIVER_FORDS: readonly Trail[] = [
  {
    id: 'heath_ford',
    points: [
      { x: 247.7, z: 390.2 },
      { x: 242.3, z: 402.4 },
    ],
    halfWidth: 1.75,
    overWater: 'ford',
    carve: false,
  },
  {
    id: 'reed_ford',
    points: [
      { x: 334.5, z: 424.4 },
      { x: 329.5, z: 437.6 },
    ],
    halfWidth: 1.75,
    overWater: 'ford',
    carve: false,
  },
  // The Mlžná ran 370 m from the bridge of Rákosná jih to Olšový brod without one.
  {
    id: 'mist_ford',
    points: [
      { x: 340.9, z: 590.7 },
      { x: 349.1, z: 603.3 },
    ],
    halfWidth: 1.75,
    overWater: 'ford',
    carve: false,
  },
  {
    id: 'croaker_ford',
    points: [
      { x: 226.9, z: 654.8 },
      { x: 235.2, z: 669.2 },
    ],
    halfWidth: 1.75,
    overWater: 'ford',
    carve: false,
  },
];

export const TRAILS: readonly Trail[] = [
  {
    // Kotelní průrva: from the end of the cauldron road through the rim gap down to the floor.
    id: 'cauldron_gap',
    points: [
      { x: 870, z: 840 },
      { x: 878, z: 856 },
      { x: 886, z: 872 },
      { x: 892, z: 884 },
    ],
    halfWidth: 4,
    // M4.17: the whole gap is the way in, not a stripe of sand on it.
    ground: 'ash',
  },
  STAG_FORD,
  ...MASSIF_TRAILS.map((points, i) => ({
    id: `massif_${i + 1}`,
    points,
    halfWidth: 7,
    // The bowl access runs along the gentle plateau; only the ledge path needs an even bed.
    carve: i > 0,
  })),
];

// --- settlements -----------------------------------------------------------------------------------

export interface Settlement {
  id: string;
  rect: Rect;
  /** Flat level is the terrain height at this point (before roads). */
  centre: Point;
}

export const SETTLEMENTS: readonly Settlement[] = [
  { id: 'rakosna', rect: rect(370, 380, 410, 420), centre: { x: 390, z: 400 } },
  { id: 'sedlo', rect: rect(776, 400, 808, 432), centre: { x: 792, z: 416 } },
  { id: 'hlaska_camp', rect: rect(814, 724, 846, 756), centre: { x: 830, z: 740 } },
  { id: 'smolna_hut', rect: rect(456, 106, 484, 134), centre: { x: 470, z: 120 } },
  { id: 'rakosna_south', rect: rect(456, 578, 484, 606), centre: { x: 470, z: 592 } },
];

// --- waystones and respawn points ------------------------------------------------------------------

/** `reachM`: how far the level circle of the stone may bend the land (default 200 m, ./heights). */
export const WAYSTONES: readonly (Point & { id: string; reachM?: number })[] = [
  { id: 'lipovec', x: 70, z: 128 },
  { id: 'paseky', x: 470, z: 140 },
  { id: 'navrsi', x: 200, z: 312 },
  { id: 'rakosna', x: 400, z: 416 },
  { id: 'blata', x: 150, z: 600 },
  { id: 'hvozd', x: 700, z: 170 },
  { id: 'sedlo', x: 800, z: 440 },
  { id: 'mohyly', x: 480, z: 760 },
  { id: 'hlaska', x: 830, z: 762 },
  { id: 'olsiny', x: 76, z: 812, reachM: 34 }, // M4.17: Tábor v olšinách, by the Olšová stezka
  { id: 'rakosna_south', x: 463, z: 600, reachM: 34 }, // M6.4: beside Zvěd Vít
];
/** Blocked disc of a waystone prop (M6.2 §3.6). */
export const WAYSTONE_BLOCK_RADIUS_M = 0.6;
/** Cobble circle around new waystones (keeps scatter at least 4 m away, M6.2 §3.10). */
export const WAYSTONE_RING_M = 7.5;

export const RESPAWN_POINTS: readonly {
  id: string;
  area: string;
  point: Point;
  waystone: string;
}[] = [
  { id: 'lipovec', area: 'town', point: { x: 60, z: 140 }, waystone: 'lipovec' },
  { id: 'rakosna', area: 'rakosna', point: { x: 392, z: 404 }, waystone: 'rakosna' },
  { id: 'sedlo', area: 'sedlo', point: { x: 792, z: 420 }, waystone: 'sedlo' },
  { id: 'hlaska', area: 'hlaska_camp', point: { x: 828, z: 744 }, waystone: 'hlaska' },
  { id: 'olsiny', area: 'alder_camp', point: { x: 71, z: 819 }, waystone: 'olsiny' },
];

/**
 * M4.17: Tábor v olšinách, the camp of Kramářka Salomena around the stone of the alder wood. No settlement in the
 * sense of `SETTLEMENTS`: nothing is levelled for it but the circle of the stone.
 */
export const ALDER_CAMP = {
  rect: rect(60, 800, 84, 824),
  person: { x: 68.5, z: 811 },
  fire: { x: 69.5, z: 805.5 },
  tents: [rect(62.3, 802, 65.7, 805), rect(61.3, 817, 64.7, 820)],
  wagon: rect(63.5, 809, 65.5, 813),
  goods: [
    { x: 66.4, z: 807.6, style: 'sacks' },
    { x: 66.2, z: 814.4, style: 'crates' },
    { x: 73.2, z: 803.4, style: 'barrels' },
  ],
} as const;

// --- mob areas (M6.2 §3.9) -------------------------------------------------------------------------

/** Mob areas of the new regions `<region>_<k>` plus the boss areas (rect x, z, width, depth). */
export const WORLD_MOB_AREAS: readonly { name: string; area: Rect }[] = [
  { name: 'glades_1', area: rect(290, 172, 350, 232) },
  { name: 'glades_2', area: rect(380, 182, 450, 250) },
  { name: 'glades_3', area: rect(484, 190, 546, 256) },
  { name: 'glades_4', area: rect(372, 30, 432, 66) },
  { name: 'heath_1', area: rect(30, 292, 96, 340) },
  { name: 'heath_2', area: rect(30, 366, 110, 444) },
  { name: 'heath_3', area: rect(196, 412, 272, 448) },
  { name: 'lake_1', area: rect(468, 286, 560, 338) },
  { name: 'lake_2', area: rect(640, 480, 696, 560) },
  { name: 'lake_3', area: rect(530, 550, 620, 610) },
  { name: 'lake_4', area: rect(334, 478, 382, 548) },
  { name: 'marsh_1', area: rect(26, 462, 108, 528) },
  { name: 'marsh_2', area: rect(200, 470, 296, 558) },
  { name: 'marsh_3', area: rect(222, 690, 322, 752) },
  { name: 'marsh_4', area: rect(26, 604, 100, 700) },
  { name: 'dusk_forest_1', area: rect(600, 30, 680, 110) },
  { name: 'dusk_forest_2', area: rect(800, 40, 900, 120) },
  { name: 'dusk_forest_3', area: rect(800, 172, 900, 260) },
  { name: 'dusk_forest_4', area: rect(920, 100, 996, 200) },
  { name: 'dusk_forest_5', area: rect(592, 192, 662, 272) },
  { name: 'alder_wood_1', area: rect(142, 782, 230, 860) },
  { name: 'alder_wood_2', area: rect(160, 900, 262, 984) },
  { name: 'alder_wood_3', area: rect(270, 800, 334, 900) },
  { name: 'highland_1', area: rect(712, 482, 760, 550) },
  { name: 'highland_2', area: rect(840, 478, 896, 534) },
  { name: 'highland_3', area: rect(816, 306, 876, 352) },
  { name: 'highland_boss', area: rect(926, 386, 962, 410) },
  { name: 'barrow_vale_1', area: rect(360, 660, 430, 740) },
  { name: 'barrow_vale_2', area: rect(360, 800, 440, 900) },
  { name: 'barrow_vale_3', area: rect(502, 660, 620, 738) },
  { name: 'barrow_vale_4', area: rect(380, 930, 460, 990) },
  { name: 'barrow_boss', area: rect(532, 832, 590, 890) },
  { name: 'ash_waste_1', area: rect(660, 690, 740, 770) },
  { name: 'ash_waste_2', area: rect(900, 660, 990, 760) },
  { name: 'ash_waste_3', area: rect(660, 840, 760, 940) },
  { name: 'ash_waste_4', area: rect(690, 952, 800, 994) },
  { name: 'ash_watch', area: rect(708, 646, 764, 682) },
  { name: 'ash_boss', area: rect(882, 884, 918, 918) },
];

// --- signposts (new boards) -------------------------------------------------------------------------

export interface WorldSignpost {
  name: string;
  at: Point;
  boards: readonly { labelKey: string; toward: Point }[];
}

/** Boards inside the valley window (M6.2 §3.1 exception 3): S4 crossroads and the three passes. */
export const VALLEY_SIGNPOSTS: readonly WorldSignpost[] = [
  {
    name: 'S4 crossroads (M6.2 board)',
    at: { x: 146.5, z: 131.5 },
    boards: [{ labelKey: 'sign.to_linden_gate', toward: { x: 200, z: 136 } }],
  },
  {
    name: 'Lipová brána (valley side)',
    at: { x: 247, z: 131 },
    boards: [
      { labelKey: 'sign.to_glades', toward: { x: 300, z: 134 } },
      { labelKey: 'sign.to_smolna', toward: { x: 300, z: 134 } },
      { labelKey: 'sign.to_lipovec', toward: { x: 200, z: 136 } },
    ],
  },
  {
    name: 'Lesní průsek (valley side)',
    at: { x: 246, z: 59 },
    boards: [
      { labelKey: 'sign.to_glades', toward: { x: 256, z: 64 } },
      { labelKey: 'sign.to_lipovec', toward: { x: 224, z: 62 } },
    ],
  },
  {
    name: 'Potoční soutěska (valley side)',
    at: { x: 102, z: 248 },
    boards: [
      { labelKey: 'sign.to_heath', toward: { x: 108, z: 256 } },
      { labelKey: 'sign.to_rakosna', toward: { x: 108, z: 256 } },
      { labelKey: 'sign.to_lipovec', toward: { x: 102, z: 232 } },
    ],
  },
];

export const WORLD_SIGNPOSTS: readonly WorldSignpost[] = [
  {
    name: 'Smolná huť fork',
    at: { x: 448, z: 136 },
    boards: [
      { labelKey: 'sign.to_smolna', toward: { x: 456, z: 131 } },
      { labelKey: 'sign.to_dusk_forest', toward: { x: 456, z: 131 } },
      { labelKey: 'sign.to_lipovec', toward: { x: 420, z: 130 } },
    ],
  },
  {
    name: 'Smolná brána (west)',
    at: { x: 548, z: 144 },
    boards: [
      { labelKey: 'sign.to_dusk_forest', toward: { x: 568, z: 140 } },
      { labelKey: 'sign.to_smolna', toward: { x: 530, z: 138 } },
    ],
  },
  {
    name: 'Hvozd',
    at: { x: 712, z: 168 },
    boards: [
      { labelKey: 'sign.to_highland', toward: { x: 726, z: 186 } },
      { labelKey: 'sign.to_sedlo', toward: { x: 726, z: 186 } },
      { labelKey: 'sign.to_glades', toward: { x: 702, z: 162 } },
    ],
  },
  {
    name: 'Návrší fork',
    at: { x: 166, z: 309 },
    boards: [
      { labelKey: 'sign.to_rakosna', toward: { x: 204, z: 304 } },
      { labelKey: 'sign.to_marsh', toward: { x: 174, z: 330 } },
      { labelKey: 'sign.to_lipovec', toward: { x: 140, z: 296 } },
    ],
  },
  {
    name: 'Rákosná square',
    at: { x: 385, z: 395 },
    boards: [
      { labelKey: 'sign.to_sedlo', toward: { x: 390, z: 380 } },
      { labelKey: 'sign.to_barrow_vale', toward: { x: 392, z: 420 } },
      { labelKey: 'sign.to_heath', toward: { x: 370, z: 400 } },
    ],
  },
  {
    name: 'Sedlo west gate',
    at: { x: 768, z: 421 },
    boards: [
      { labelKey: 'sign.to_sedlo', toward: { x: 792, z: 416 } },
      { labelKey: 'sign.to_rakosna', toward: { x: 742, z: 412 } },
    ],
  },
  {
    name: 'Sedlo south',
    at: { x: 785, z: 446 },
    boards: [
      { labelKey: 'sign.to_ash_waste', toward: { x: 790, z: 470 } },
      { labelKey: 'sign.to_hlaska', toward: { x: 790, z: 470 } },
      { labelKey: 'sign.to_dusk_forest', toward: { x: 792, z: 432 } },
    ],
  },
  {
    name: 'Rákosná jih',
    at: { x: 463, z: 572 },
    boards: [
      { labelKey: 'sign.to_barrow_vale', toward: { x: 469, z: 580 } },
      { labelKey: 'sign.to_rakosna', toward: { x: 458, z: 560 } },
    ],
  },
  {
    name: 'Mohyly',
    at: { x: 456, z: 772 },
    boards: [
      { labelKey: 'sign.to_ash_waste', toward: { x: 520, z: 778 } },
      { labelKey: 'sign.to_hlaska', toward: { x: 520, z: 778 } },
      { labelKey: 'sign.to_rakosna', toward: { x: 458, z: 740 } },
    ],
  },
  {
    name: 'Blata',
    at: { x: 166, z: 606 },
    boards: [
      { labelKey: 'sign.to_alder_wood', toward: { x: 150, z: 640 } },
      { labelKey: 'sign.to_alder_camp', toward: { x: 150, z: 640 } },
      { labelKey: 'sign.to_heath', toward: { x: 158, z: 592 } },
    ],
  },
  {
    name: 'Kamenný stůl',
    at: { x: 333.6, z: 136.2 },
    boards: [{ labelKey: 'sign.to_stone_table', toward: { x: 330, z: 147 } }],
  },
  {
    name: 'Olšový brod',
    at: { x: 130, z: 712 },
    boards: [
      { labelKey: 'sign.to_alder_camp', toward: { x: 120, z: 730 } },
      { labelKey: 'sign.to_marsh', toward: { x: 138, z: 672 } },
    ],
  },
];
