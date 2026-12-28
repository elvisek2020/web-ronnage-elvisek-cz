/**
 * M6.2 (docs/milestones/M6.2.md §3.7, ADR 0039): the ONE deterministic tree/rock scatter of the
 * new regions, shared by tools/map-gen (blocks trunk cells in the nav grid) and the client
 * (draws the trees). No per-tree data is stored anywhere: both sides call `scatterCell` for a
 * 32 m cell with the same lookups and get bit-identical results.
 *
 * Determinism rules (MUST, checked by scatter.test.ts and map-gen tests):
 * - integer hashing only (`Math.imul`, shifts, xor); floats only from `+ - * /` and `Math.floor`
 *   (IEEE-754 identical in Node and every browser) - never `Math.sin/cos/pow/random`;
 * - candidates come in a fixed order (sub-cell row-major), the caller's lookups decide acceptance:
 *   a candidate is kept iff `presetFor(biome, ground)` is non-null for the biome and ground AT THE
 *   CANDIDATE POSITION (ground = the 1 m scene cell containing it = tile (2⌊x⌋, 2⌊z⌋) of the map,
 *   biome = the 8 m biome cell containing it) and its kind is allowed on that ground;
 * - the `valley` biome never scatters (the M4 window keeps its tmj props byte-identical).
 *
 * M4.17 (ADR 0060): there are no thickets (closed woods) any more: what closes land is rock, water or a thing one
 * sees. Woods are open enough to see and to fight in (`GROVE_FILL`), rarer still where mobs live
 * (`SCATTER_THIN`), dense only along the western edge of the alder wood (`SCATTER_DENSE`). The two dark woods keep
 * their depth in stands of trees away from the mobs (`standDensity`).
 *
 * The tables below are generator data like tools/map-gen/src/layout.ts (they shape collision),
 * not tunable game balance. Owner: W1 (map-gen); the client only reads them.
 */
import type { Biome, GroundType } from '@ronnage/content-schema';
import { EAST_CLEARINGS, EAST_PRESETS } from './scatter-east';
import type { ScatterClearing, ScatterKind, ScatterKindRule, ScatterPreset } from './scatter-types';
import { WEST_CLEARINGS, WEST_PRESETS } from './scatter-west';

export type { ScatterClearing, ScatterKind, ScatterKindRule, ScatterPreset } from './scatter-types';

/**
 * Seed of the world scatter of `zone.greenhollow`: `hashInts(DEFAULT_SEED, 7)` of tools/map-gen
 * (DEFAULT_SEED 20261221; a map-gen test keeps the two in sync). The client bakes it in instead of
 * reading it from the scene; map-gen blocks the trunks of exactly this scatter.
 */
export const SCATTER_SEED = 3_120_574_160;

/** Edge of one scatter cell (m). Cell (cx, cz) covers x in [cx*32, cx*32+32). */
export const SCATTER_CELL_M = 32;
/** Each cell is split into SUB x SUB jitter slots; at most one candidate per slot (spacing). */
export const SCATTER_SUB = 8;

/** Placed scatter instance (metres, radians in the prop `rot` convention). */
export interface ScatterInstance {
  kind: ScatterKind;
  x: number;
  z: number;
  rot: number;
  scale: number;
  blocks: ScatterKindRule['blocks'];
  radiusM: number;
}

const tree = (kind: ScatterKind, weight: number, scale: readonly [number, number]) =>
  ({ kind, weight, scale, blocks: 'trunk' }) as const;
const visual = (kind: ScatterKind, weight: number, scale: readonly [number, number]) =>
  ({ kind, weight, scale, blocks: 'none' }) as const;
const rock = (
  kind: ScatterKind,
  weight: number,
  scale: readonly [number, number],
  radiusM: number,
) => ({ kind, weight, scale, blocks: 'round', radiusM }) as const;

/**
 * Presets per biome and ground type (M6.2.md §3.7, tuned by W1). The largest blocking footprint
 * is a `rock_large` of radius 1.2 m × 1.4 = 1.68 m: roads carry a 1.5 m `sand` verge (no preset
 * anywhere), so no scatter collision reaches a road centre line, and waystones sit in a 7.5 m
 * cobble circle, so their 4 m ring stays free (docs/maps.md).
 * Missing entry = nothing grows there. Ground types not listed (dirt, cobble, water, bridge, ford,
 * boardwalk, ember, snow) never get scatter, which keeps roads, plazas, waystone circles and water
 * free without extra rules.
 */
export const SCATTER_PRESETS: Readonly<
  Partial<Record<Biome, Partial<Record<GroundType, ScatterPreset>>>>
> = {
  glades: {
    grass: {
      fill: 0.07,
      kinds: [
        tree('tree_birch', 4, [0.9, 1.3]),
        tree('tree_oak', 3, [0.9, 1.4]),
        visual('bush', 4, [0.8, 1.3]),
        rock('rock_small', 1, [0.8, 1.4], 0.5),
      ],
    },
    forest: {
      fill: 0.13,
      kinds: [
        tree('tree_oak', 4, [1, 1.5]),
        tree('tree_birch', 3, [1, 1.4]),
        visual('bush', 3, [0.8, 1.3]),
      ],
    },
  },
  heath: {
    heath: {
      fill: 0.05,
      kinds: [
        visual('bush', 5, [0.6, 1.1]),
        rock('rock_small', 2, [0.8, 1.6], 0.5),
        rock('rock_large', 1, [0.8, 1.2], 1.2),
        tree('tree_pine', 1, [0.8, 1.1]),
      ],
    },
    grass: {
      fill: 0.02,
      kinds: [visual('bush', 3, [0.7, 1.1]), tree('tree_birch', 1, [0.9, 1.2])],
    },
  },
  lake: {
    grass: {
      fill: 0.04,
      kinds: [
        tree('tree_birch', 3, [1, 1.4]),
        tree('tree_oak', 2, [1, 1.3]),
        visual('bush', 3, [0.8, 1.2]),
      ],
    },
    sand: { fill: 0.05, kinds: [visual('reeds', 1, [0.8, 1.3])] },
    mud: { fill: 0.2, kinds: [visual('reeds', 1, [0.9, 1.4])] },
  },
  marsh: {
    mud: {
      fill: 0.12,
      kinds: [
        visual('reeds', 6, [0.9, 1.5]),
        tree('tree_dead', 2, [0.8, 1.2]),
        tree('tree_twisted', 1, [0.8, 1.1]),
      ],
    },
    grass: {
      fill: 0.05,
      kinds: [tree('tree_twisted', 2, [0.8, 1.2]), visual('bush', 3, [0.8, 1.2])],
    },
  },
  dusk_forest: {
    forest: {
      fill: 0.14,
      kinds: [
        tree('tree_pine', 6, [1.2, 1.9]),
        tree('tree_twisted', 2, [1, 1.4]),
        visual('bush', 3, [0.9, 1.4]),
        rock('rock_large', 1, [0.8, 1.3], 1.2),
      ],
    },
    grass: { fill: 0.1, kinds: [tree('tree_pine', 3, [1, 1.6]), visual('bush', 3, [0.8, 1.3])] },
  },
  alder_wood: {
    forest: {
      fill: 0.13,
      kinds: [
        tree('tree_twisted', 4, [1, 1.5]),
        tree('tree_oak', 2, [1.1, 1.6]),
        visual('bush', 3, [0.9, 1.4]),
      ],
    },
    mud: {
      fill: 0.15,
      kinds: [tree('tree_twisted', 2, [0.9, 1.3]), visual('reeds', 3, [0.9, 1.3])],
    },
  },
  highland: {
    grass: {
      fill: 0.04,
      kinds: [
        tree('tree_pine', 3, [0.9, 1.4]),
        rock('rock_large', 2, [0.9, 1.4], 1.2),
        rock('rock_small', 3, [0.8, 1.6], 0.5),
      ],
    },
    rock: {
      fill: 0.04,
      kinds: [rock('rock_large', 3, [1, 1.4], 1.2), rock('rock_small', 3, [0.8, 1.6], 0.5)],
    },
  },
  barrow_vale: {
    grass: {
      fill: 0.03,
      kinds: [
        tree('tree_oak', 2, [1, 1.5]),
        tree('tree_birch', 1, [0.9, 1.3]),
        visual('bush', 3, [0.7, 1.1]),
        rock('rock_small', 2, [0.8, 1.3], 0.5),
      ],
    },
    heath: {
      fill: 0.03,
      kinds: [visual('bush', 3, [0.6, 1]), rock('rock_small', 1, [0.8, 1.2], 0.5)],
    },
  },
  ash_waste: {
    ash: {
      fill: 0.04,
      kinds: [
        tree('tree_dead', 4, [0.9, 1.5]),
        rock('rock_large', 2, [0.9, 1.4], 1.2),
        rock('rock_small', 3, [0.8, 1.5], 0.5),
      ],
    },
  },
  // M6.3 (docs/milestones/M6.3.md §4.3): the meadows of Kotvín, their copses and river banks.
  harbor_vale: {
    grass: {
      fill: 0.05,
      kinds: [
        tree('tree_oak', 5, [0.9, 1.4]),
        tree('tree_birch', 3, [0.9, 1.3]),
        visual('bush', 4, [0.8, 1.3]),
        rock('rock_small', 1, [0.8, 1.4], 0.5),
      ],
    },
    forest: {
      fill: 0.13,
      kinds: [
        tree('tree_oak', 4, [1, 1.5]),
        tree('tree_birch', 2, [1, 1.4]),
        tree('tree_pine', 2, [1, 1.5]),
        visual('bush', 3, [0.8, 1.3]),
      ],
    },
    mud: { fill: 0.3, kinds: [visual('reeds', 1, [0.8, 1.3])] },
  },
  salt_flats: WEST_PRESETS,
  crow_cliffs: EAST_PRESETS,
};

/**
 * M6.3: places of `zone.greenhollow` where nothing scatters although the ground would allow it: the
 * yards and lawns of Kotvín and a belt in front of its walls, the suburb, the farms and the view from
 * the pass over the fields (their trees are placed props). Like the presets this shapes collision, so
 * map-gen and the client must see the same list.
 */
export const SCATTER_CLEARINGS: readonly ScatterClearing[] = [
  { x0: 412, z0: 1212, x1: 626, z1: 1412 }, // Kotvín and the belt in front of the walls
  { x0: 612, z0: 1282, x1: 664, z1: 1334 }, // the stone bridge and Říční brána
  { x0: 466, z0: 1062, x1: 574, z1: 1232 }, // view from Kupecká soutěska along the avenue
  { x0: 642, z0: 1274, x1: 706, z1: 1386 }, // Zářečí with its orchard
  { x0: 384, z0: 1166, x1: 438, z1: 1220 }, // the windmill
  { x0: 380, z0: 1246, x1: 440, z1: 1320 }, // the farm at the salt road
  { x0: 682, z0: 1396, x1: 738, z1: 1460 }, // the lighthouse
  { x0: 672, z0: 1380, x1: 700, z1: 1398 }, // the way up to it from the west
  { x0: 622, z0: 1056, x1: 660, z1: 1120 }, // Stříbrný pád and the first bends of the river
  { x0: 632, z0: 1036, x1: 654, z1: 1060 }, // the stream above the fall
  { x0: 568, z0: 1104, x1: 616, z1: 1162 }, // the orchard of the vale: only its own rows of trees
  { x0: 676, z0: 1098, x1: 728, z1: 1150 }, // the orchard on the hill
  // M4.17, the old land:
  { x0: 854, z0: 854, x1: 946, z1: 946 }, // floor of Popelný kotel: room for the fight with the elite
  { x0: 856, z0: 828, x1: 904, z1: 878 }, // Kotelní průrva, the way down to it
  { x0: 312, z0: 132, x1: 348, z1: 168 }, // Kamenný stůl: its ring of trees and bushes is placed
  { x0: 52, z0: 792, x1: 94, z1: 832 }, // the camp in the alder wood
  { x0: 797, z0: 360, x1: 829, z1: 390 }, // Vyhlídka na Hřebeni: open all round, or it is no view (M6.4: moved)
  { x0: 32, z0: 832, x1: 60, z1: 860 }, // two glades for the nibblers in the dense edge of the alder wood
  { x0: 33, z0: 927, x1: 63, z1: 957 },
  { x0: 26, z0: 886, x1: 56, z1: 914 }, // Liščí doupě: its boulders and its tree are placed, the chest is seen
  // R2.2: the camps of the Popeláři (tools/map-gen ash-camps.ts) and the arch at the foot of Černá Hláska.
  { x0: 656, z0: 640, x1: 688, z1: 672 },
  { x0: 645, z0: 968, x1: 675, z1: 998 },
  { x0: 933, z0: 989, x1: 963, z1: 1019 },
  { x0: 697, z0: 594, x1: 713, z1: 608 },
  // H1: the castle over Pobořená brána with its moat and ward (`CASTLE_LAND` and the wander of the edges), and the way up to its outer gate.
  { x0: 886, z0: 480, x1: 1010, z1: 612 },
  { x0: 848, z0: 578, x1: 886, z1: 600 },
  // M6.4: Slaniska and Vraní útesy keep their own lists.
  ...WEST_CLEARINGS,
  ...EAST_CLEARINGS,
];

/**
 * M4.17: where mobs live in the old land a chosen tree or stone stays only with probability `SCATTER_THIN_KEEP`, so
 * one can see and fight. Decided after everything else: trees disappear, none moves. The rectangles are
 * `WORLD_MOB_AREAS` of tools/map-gen, `SCATTER_THIN_MARGIN_M` wider on every side (a map-gen test compares them).
 */
export const SCATTER_THIN_KEEP = 0.45;
export const SCATTER_THIN_MARGIN_M = 4;
export const SCATTER_THIN: readonly ScatterClearing[] = [
  { x0: 290, z0: 172, x1: 350, z1: 232 }, // glades_1
  { x0: 380, z0: 182, x1: 450, z1: 250 }, // glades_2
  { x0: 484, z0: 190, x1: 546, z1: 256 }, // glades_3
  { x0: 372, z0: 30, x1: 432, z1: 66 }, // glades_4
  { x0: 30, z0: 292, x1: 96, z1: 340 }, // heath_1
  { x0: 30, z0: 366, x1: 110, z1: 444 }, // heath_2
  { x0: 196, z0: 412, x1: 272, z1: 448 }, // heath_3
  { x0: 468, z0: 286, x1: 560, z1: 338 }, // lake_1
  { x0: 640, z0: 480, x1: 696, z1: 560 }, // lake_2
  { x0: 530, z0: 550, x1: 620, z1: 610 }, // lake_3
  { x0: 334, z0: 478, x1: 382, z1: 548 }, // lake_4
  { x0: 26, z0: 462, x1: 108, z1: 528 }, // marsh_1
  { x0: 200, z0: 470, x1: 296, z1: 558 }, // marsh_2
  { x0: 222, z0: 690, x1: 322, z1: 752 }, // marsh_3
  { x0: 26, z0: 604, x1: 100, z1: 700 }, // marsh_4
  { x0: 600, z0: 30, x1: 680, z1: 110 }, // dusk_forest_1
  { x0: 800, z0: 40, x1: 900, z1: 120 }, // dusk_forest_2
  { x0: 800, z0: 172, x1: 900, z1: 260 }, // dusk_forest_3
  { x0: 920, z0: 100, x1: 996, z1: 200 }, // dusk_forest_4
  { x0: 592, z0: 192, x1: 662, z1: 272 }, // dusk_forest_5
  { x0: 142, z0: 782, x1: 230, z1: 860 }, // alder_wood_1
  { x0: 160, z0: 900, x1: 262, z1: 984 }, // alder_wood_2
  { x0: 270, z0: 800, x1: 334, z1: 900 }, // alder_wood_3
  { x0: 712, z0: 482, x1: 760, z1: 550 }, // highland_1
  { x0: 840, z0: 478, x1: 892, z1: 534 }, // highland_2
  { x0: 816, z0: 306, x1: 876, z1: 352 }, // highland_3
  { x0: 926, z0: 386, x1: 962, z1: 410 }, // highland_boss
  { x0: 360, z0: 660, x1: 430, z1: 740 }, // barrow_vale_1
  { x0: 360, z0: 800, x1: 440, z1: 900 }, // barrow_vale_2
  { x0: 502, z0: 660, x1: 620, z1: 738 }, // barrow_vale_3
  { x0: 380, z0: 930, x1: 460, z1: 990 }, // barrow_vale_4
  { x0: 532, z0: 832, x1: 590, z1: 890 }, // barrow_boss
  { x0: 660, z0: 690, x1: 740, z1: 770 }, // ash_waste_1
  { x0: 900, z0: 660, x1: 990, z1: 760 }, // ash_waste_2
  { x0: 660, z0: 840, x1: 760, z1: 940 }, // ash_waste_3
  { x0: 690, z0: 952, x1: 800, z1: 994 }, // ash_waste_4
  { x0: 708, z0: 646, x1: 764, z1: 682 }, // ash_watch
  { x0: 882, z0: 884, x1: 918, z1: 918 }, // ash_boss
];

/** A round mob area: centre and radius (m). */
export interface ScatterCircle {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

/**
 * The round spawns of the old land (content/zones/greenhollow.yaml, a map-gen test compares them), thinned like
 * the rectangles above.
 */
export const SCATTER_THIN_CIRCLES: readonly ScatterCircle[] = [
  { x: 518, z: 110, radius: 12 }, // glade_doe
  { x: 296, z: 44, radius: 12 }, // glade_doe
  { x: 326, z: 110, radius: 12 }, // glade_doe
  { x: 494, z: 44, radius: 12 }, // russet_fox
  { x: 410, z: 146, radius: 12 }, // glade_doe
  { x: 374, z: 110, radius: 12 }, // glade_doe
  { x: 236, z: 332, radius: 12 }, // heath_vole
  { x: 158, z: 320, radius: 12 }, // heath_vole
  { x: 296, z: 314, radius: 12 }, // heath_vole
  { x: 290, z: 368, radius: 12 }, // heath_vole
  { x: 152, z: 374, radius: 12 }, // heath_vole
  { x: 134, z: 272, radius: 12 }, // heath_vole
  { x: 680, z: 374, radius: 12 }, // reed_toad
  { x: 356, z: 350, radius: 12 }, // shore_doe
  { x: 458, z: 536, radius: 12 }, // reed_toad
  { x: 440, z: 392, radius: 12 }, // shore_doe
  { x: 614, z: 350, radius: 12 }, // reed_toad
  { x: 626, z: 416, radius: 12 }, // shore_doe
  { x: 338, z: 410, radius: 12 }, // reed_toad
  { x: 416, z: 596, radius: 12 }, // mud_boar, shore_shellback
  { x: 698, z: 428, radius: 12 }, // shore_doe
  { x: 422, z: 338, radius: 12 }, // reed_toad
  { x: 176, z: 632, radius: 12 }, // mist_croaker
  { x: 152, z: 692, radius: 12 }, // mist_croaker
  { x: 254, z: 626, radius: 12 }, // mist_croaker, bog_toad
  { x: 134, z: 740, radius: 12 }, // mist_croaker
  { x: 332, z: 620, radius: 12 }, // mist_croaker, reed_spider
  { x: 164, z: 518, radius: 12 }, // mist_croaker
  { x: 122, z: 578, radius: 12 }, // mist_croaker
  { x: 980, z: 296, radius: 12 }, // dusk_doe
  { x: 968, z: 38, radius: 12 }, // dusk_wolf, moss_stag
  { x: 740, z: 104, radius: 12 }, // dusk_doe
  { x: 782, z: 296, radius: 12 }, // dusk_doe
  { x: 74, z: 770, radius: 12 }, // alder_nibbler
  { x: 92, z: 962, radius: 12 }, // mist_fox
  { x: 86, z: 848, radius: 12 }, // alder_nibbler
  { x: 320, z: 968, radius: 12 }, // mist_fox, root_weaver
  { x: 830, z: 620, radius: 12 }, // crag_aurochs
  { x: 734, z: 302, radius: 12 }, // crag_aurochs
  { x: 982, z: 628, radius: 12 }, // crag_aurochs, granite_shell
  { x: 746, z: 398, radius: 12 }, // crag_aurochs
  { x: 860, z: 416, radius: 12 }, // crag_aurochs, ridge_wolf
  { x: 806, z: 566, radius: 12 }, // crag_aurochs
  { x: 870, z: 568, radius: 12 }, // crag_aurochs
  { x: 764, z: 350, radius: 12 }, // crag_aurochs
  { x: 596, z: 980, radius: 12 }, // barrow_vole, barrow_viper
  { x: 494, z: 794, radius: 12 }, // barrow_vole
  { x: 524, z: 956, radius: 12 }, // barrow_vole
  { x: 620, z: 782, radius: 12 }, // barrow_vole
  { x: 446, z: 770, radius: 12 }, // barrow_vole
  { x: 830, z: 806, radius: 12 }, // cinder_beetle
  { x: 980, z: 980, radius: 12 }, // ember_hound
  { x: 980, z: 842, radius: 12 }, // cinder_beetle, slag_boar
  { x: 824, z: 692, radius: 12 }, // cinder_beetle
  { x: 872, z: 986, radius: 12 }, // cinder_beetle, ash_crawler
  { x: 770, z: 800, radius: 12 }, // cinder_beetle
  { x: 890, z: 812, radius: 12 }, // cinder_beetle
  { x: 818, z: 878, radius: 12 }, // ember_hound
  { x: 986, z: 908, radius: 12 }, // cinder_beetle, slag_boar
  { x: 866, z: 662, radius: 12 }, // cinder_beetle
  { x: 122, z: 796, radius: 9 }, // alder_nibbler
  { x: 46, z: 846, radius: 9 }, // alder_nibbler
  { x: 48, z: 942, radius: 10 }, // alder_nibbler, alder_wolf
  { x: 925, z: 304, radius: 12 }, // dusk_doe
  { x: 982, z: 331, radius: 8 }, // crag_aurochs
  { x: 736, z: 40, radius: 12 }, // dusk_doe, dusk_wolf
  { x: 668, z: 188, radius: 10 }, // dusk_doe
  { x: 432, z: 88, radius: 10 }, // glade_doe
  { x: 490, z: 926, radius: 12 }, // barrow_vole
  { x: 610, z: 926, radius: 12 }, // barrow_vole, barrow_fox
  { x: 662, z: 990, radius: 1 }, // ash_stoker, ash_smoker
  { x: 566, z: 146, radius: 12 }, // glade_doe
  { x: 491, z: 152, radius: 12 }, // glade_doe
  { x: 275, z: 119, radius: 12 }, // glade_doe
  { x: 536, z: 65, radius: 12 }, // glade_boar, glade_doe
  { x: 209, z: 290, radius: 12 }, // heath_vole
  { x: 197, z: 359, radius: 12 }, // heath_vole
  { x: 240, z: 371, radius: 12 }, // heath_vole, heath_viper
  { x: 164, z: 416, radius: 12 }, // heath_vole
  { x: 653, z: 608, radius: 12 }, // mud_boar, shore_doe
  { x: 470, z: 623, radius: 12 }, // shore_doe
  { x: 353, z: 290, radius: 12 }, // shore_doe, water_snake
  { x: 671, z: 317, radius: 12 }, // shore_shellback, reed_toad
  { x: 892, z: 454, radius: 10 }, // crag_aurochs
  { x: 800, z: 479, radius: 12 }, // crag_aurochs
  { x: 918, z: 630, radius: 12 }, // granite_shell, crag_aurochs
  { x: 926, z: 452, radius: 12 }, // ridge_wolf, crag_aurochs
  { x: 794, z: 629, radius: 12 }, // granite_shell, crag_aurochs
  { x: 152, z: 458, radius: 12 }, // mist_croaker
  { x: 38, z: 566, radius: 12 }, // peat_snake, mist_croaker
  { x: 212, z: 596, radius: 12 }, // bog_toad, mist_croaker
  { x: 734, z: 224, radius: 12 }, // dusk_doe
  { x: 725, z: 164, radius: 12 }, // dusk_doe
  { x: 947, z: 248, radius: 12 }, // grove_weaver, dusk_doe
  { x: 104, z: 905, radius: 12 }, // mist_fox, alder_nibbler
  { x: 66, z: 893, radius: 12 }, // alder_nibbler
  { x: 38, z: 800, radius: 12 }, // alder_nibbler
  { x: 554, z: 785, radius: 12 }, // barrow_vole
  { x: 485, z: 851, radius: 12 }, // barrow_vole
  { x: 626, z: 830, radius: 12 }, // barrow_vole
  { x: 678, z: 662, radius: 1 }, // ash_stoker, ash_smoker
  { x: 678, z: 650, radius: 1 }, // ash_stoker, ash_smoker
  { x: 666, z: 662, radius: 1 }, // ash_shieldbearer, ash_brander
  { x: 666, z: 650, radius: 1 }, // ash_master, ash_bellringer
  { x: 948, z: 1011, radius: 1 }, // ash_stoker, ash_smoker
  { x: 665, z: 978, radius: 1 }, // ash_shieldbearer, ash_brander
  { x: 954, z: 1000.5, radius: 1 }, // ash_stoker, ash_smoker
  { x: 653, z: 981.5, radius: 1 }, // ash_stoker, ash_bellringer
  { x: 942, z: 1000.5, radius: 1 }, // ash_shieldbearer, ash_brander
  { x: 791, z: 743, radius: 12 }, // cinder_beetle
  { x: 926, z: 971, radius: 12 }, // ash_crawler, cinder_beetle
  { x: 944, z: 803, radius: 12 }, // ember_hound, cinder_beetle
];

/**
 * Stands: between the mob areas the trees of the two dark woods gather in clumps of 6 to 12 with trunks 5 to 6 m
 * apart, clearings in between. Slots of one colour of a chessboard, so no two trunks of a stand are neighbours.
 * Nowhere within `STAND_MARGIN_M` of a mob area.
 */
export const STAND_BIOMES: ReadonlySet<Biome> = new Set<Biome>(['dusk_forest', 'alder_wood']);
export const STAND_FILL = 0.8;
export const STAND_MARGIN_M = 12;
/** Lattice of the stands (m) and the noise values where one begins and where it is full. */
const STAND_SCALE_M = 32;
const STAND_EDGE = 0.55;
const STAND_CORE = 0.63;
/** What is left of the ordinary fill between the stands. */
const STAND_BETWEEN = 0.55;

/** Woods that stay dense on purpose, all over instead of in stands: a trunk every 5.5 m, passable. */
export const SCATTER_DENSE: readonly ScatterClearing[] = [
  { x0: 0, z0: 776, x1: 66, z1: 1024 }, // western edge of Černé olšiny
];

const within = (area: ScatterClearing, x: number, z: number, margin = 0): boolean =>
  x >= area.x0 - margin && x < area.x1 + margin && z >= area.z0 - margin && z < area.z1 + margin;

/** True within `margin` metres of a place where mobs of the old land live. */
export function nearMobs(x: number, z: number, margin: number): boolean {
  return (
    SCATTER_THIN.some((area) => within(area, x, z, margin)) ||
    SCATTER_THIN_CIRCLES.some(
      (c) => (x - c.x) * (x - c.x) + (z - c.z) * (z - c.z) < (c.radius + margin) ** 2,
    )
  );
}

/** The preset of a biome and ground type, null when nothing grows there. */
export function presetFor(biome: Biome, ground: GroundType): ScatterPreset | null {
  if (biome === 'valley') return null;
  return SCATTER_PRESETS[biome]?.[ground] ?? null;
}

/** 32-bit integer hash of (seed, a, b, salt) → uint32. */
export function hash32(seed: number, a: number, b: number, salt: number): number {
  let h = Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(a | 0, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0xc2b2ae3d) ^ Math.imul(b | 0, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 13), 0x165667b1) ^ Math.imul(salt | 0, 0x2545f491);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  return h >>> 0;
}

/** uint32 → [0, 1) using only a division (exact in IEEE-754). */
const unit = (value: number) => value / 4_294_967_296;

const TWO_PI = 6.283185307179586;

/** Lattice of the grove mask (m): trees gather in groves and forest masses of about this size. */
export const GROVE_SCALE_M = 80;
/** Grove mask value where groves begin and where their dense core is reached. */
const GROVE_EDGE = 0.44;
const GROVE_CORE = 0.72;
/**
 * Slot fill of a grove core for presets with trees: a trunk every 8 m on average, so one sees and fights between
 * them (owner's feedback; the coast since M6.3, the whole world since M4.17, 0.62 before).
 */
export const GROVE_FILL = 0.24;
/** Most any slot is ever filled. */
const MAX_FILL = 0.78;

/** Smoothstep of t in [0, 1] (polynomial only: deterministic everywhere). */
const smooth01 = (t: number) => {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
};

/** Bilinear value noise 0–1 on a `scale` m lattice of the integer hash (polynomial weights). */
export function latticeNoise(
  seed: number,
  x: number,
  z: number,
  scale: number,
  salt: number,
): number {
  const fx = x / scale;
  const fz = z / scale;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const tx = smooth01(fx - ix);
  const tz = smooth01(fz - iz);
  const a = unit(hash32(seed, ix, iz, salt));
  const b = unit(hash32(seed, ix + 1, iz, salt));
  const c = unit(hash32(seed, ix, iz + 1, salt));
  const d = unit(hash32(seed, ix + 1, iz + 1, salt));
  const top = a + (b - a) * tx;
  const bottom = c + (d - c) * tx;
  return top + (bottom - top) * tz;
}

/** The edges of a clearing wander by at most this much inwards or outwards (m). */
export const SCATTER_CLEARING_WANDER_M = 8;

/** True where the scatter is switched off (`SCATTER_CLEARINGS`, ragged edges). Pure. */
export function scatterCleared(x: number, z: number): boolean {
  if (!SCATTER_CLEARINGS.some((area) => within(area, x, z, SCATTER_CLEARING_WANDER_M)))
    return false;
  const grow = 2 * SCATTER_CLEARING_WANDER_M * (latticeNoise(SCATTER_SEED, x, z, 22, 902) - 0.5);
  return SCATTER_CLEARINGS.some((area) => within(area, x, z, grow));
}

/**
 * Grove mask 0–1 at (x, z) (round 1, M6.2 §3.7): two octaves of lattice noise (80 m and 31 m).
 * High values are forest masses, low values open meadows. Shared by map-gen and the client
 * (the client also rings groves with decorative undergrowth). Pure and deterministic.
 */
export function groveDensity(seed: number, x: number, z: number): number {
  return (
    latticeNoise(seed, x, z, GROVE_SCALE_M, 900) * 0.7 +
    latticeNoise(seed, x, z, GROVE_SCALE_M * 0.39, 901) * 0.3
  );
}

/** Grove core weight 0–1 of a grove mask value (0 in meadows, 1 in dense cores). */
export function groveCore(mask: number): number {
  return smooth01((mask - GROVE_EDGE) / (GROVE_CORE - GROVE_EDGE));
}

/** The noise of the stands, 0–1: one begins at 0.55 and is full at 0.63 (the client draws a softer floor under them). Pure. */
export const standNoise = (x: number, z: number): number =>
  latticeNoise(SCATTER_SEED, x, z, STAND_SCALE_M, 903);

/**
 * How much (x, z) belongs to a stand of trees, 0–1 (1 in `SCATTER_DENSE`). Shared by map-gen, which blocks the
 * trunks, and the client, which darkens the ground under them and lets ferns grow there. Pure.
 */
export function standDensity(biome: Biome, x: number, z: number): number {
  if (!STAND_BIOMES.has(biome)) return 0;
  if (SCATTER_DENSE.some((area) => within(area, x, z))) return 1;
  const v = standNoise(x, z);
  if (v <= STAND_EDGE || nearMobs(x, z, STAND_MARGIN_M)) return 0;
  return smooth01((v - STAND_EDGE) / (STAND_CORE - STAND_EDGE));
}

const TREE_SCATTER_KINDS: ReadonlySet<ScatterKind> = new Set([
  'tree_pine',
  'tree_oak',
  'tree_birch',
  'tree_dead',
  'tree_twisted',
]);

/**
 * Slot fill of a preset under the grove mask: meadows keep a third of the preset's fill, grove
 * cores take up to GROVE_FILL (presets with trees) or twice the fill. Pure.
 */
export function groveFill(preset: ScatterPreset, core: number): number {
  const hasTrees = preset.kinds.some((rule) => TREE_SCATTER_KINDS.has(rule.kind));
  const scaled = preset.fill * (0.35 + 1.65 * core);
  const grove = hasTrees ? (preset.grove ?? GROVE_FILL) * core * core : 0;
  return Math.min(MAX_FILL, Math.max(scaled, grove));
}

/** Lookups the caller provides (map-gen from its canvas, the client from the scene). */
export interface ScatterLookup {
  biomeAt(x: number, z: number): Biome;
  groundAt(x: number, z: number): GroundType;
}

/**
 * Accepted scatter instances of cell (cx, cz), in slot order. Pure and deterministic: the same
 * seed, cell and lookups give identical results in Node and browsers.
 */
export function scatterCell(
  seed: number,
  cx: number,
  cz: number,
  lookup: ScatterLookup,
): ScatterInstance[] {
  const out: ScatterInstance[] = [];
  const slot = SCATTER_CELL_M / SCATTER_SUB;
  for (let sz = 0; sz < SCATTER_SUB; sz++) {
    for (let sx = 0; sx < SCATTER_SUB; sx++) {
      const index = sz * SCATTER_SUB + sx;
      const hx = hash32(seed, cx * SCATTER_SUB + sx, cz * SCATTER_SUB + sz, 1);
      const hz = hash32(seed, cx * SCATTER_SUB + sx, cz * SCATTER_SUB + sz, 2);
      // Stay 0.75 m inside the slot so trunks of neighbouring slots never touch.
      const x = cx * SCATTER_CELL_M + sx * slot + 0.75 + unit(hx) * (slot - 1.5);
      const z = cz * SCATTER_CELL_M + sz * slot + 0.75 + unit(hz) * (slot - 1.5);
      const preset = presetFor(lookup.biomeAt(x, z), lookup.groundAt(x, z));
      if (!preset || scatterCleared(x, z)) continue;
      // Round 1: the grove mask gathers trees into forest masses with open meadows between.
      const core = groveCore(groveDensity(seed, x, z));
      const wooded = preset.kinds.some((rule) => TREE_SCATTER_KINDS.has(rule.kind));
      const biome = lookup.biomeAt(x, z);
      const stand = wooded ? standDensity(biome, x, z) : 0;
      let fill = groveFill(preset, core);
      if (wooded && STAND_BIOMES.has(biome)) {
        const even = (cx * SCATTER_SUB + sx + cz * SCATTER_SUB + sz) % 2 === 0;
        fill *= STAND_BETWEEN;
        fill += ((even ? STAND_FILL : 0) - fill) * stand;
      }
      if (unit(hash32(seed, cx, cz, 100 + index)) >= fill) continue;
      // Inside grove cores and stands only the preset's trees grow (undergrowth comes from the client).
      const kinds =
        (core > 0.5 || stand > 0.5) && wooded
          ? preset.kinds.filter((rule) => TREE_SCATTER_KINDS.has(rule.kind))
          : preset.kinds;
      let total = 0;
      for (const rule of kinds) total += rule.weight;
      let pick = unit(hash32(seed, cx, cz, 300 + index)) * total;
      let chosen = kinds[kinds.length - 1] as ScatterKindRule;
      for (const rule of kinds) {
        if (pick < rule.weight) {
          chosen = rule;
          break;
        }
        pick -= rule.weight;
      }
      if (
        chosen.blocks !== 'none' &&
        nearMobs(x, z, SCATTER_THIN_MARGIN_M) &&
        unit(hash32(seed, cx, cz, 1100 + index)) >= SCATTER_THIN_KEEP
      )
        continue;
      const [s0, s1] = chosen.scale;
      // Trees grow taller in the grove cores (0.8× at the edge → 1.25× in the core).
      const groveScale = TREE_SCATTER_KINDS.has(chosen.kind) ? 0.8 + 0.45 * core : 1;
      const scale = (s0 + unit(hash32(seed, cx, cz, 500 + index)) * (s1 - s0)) * groveScale;
      out.push({
        kind: chosen.kind,
        x,
        z,
        rot: unit(hash32(seed, cx, cz, 700 + index)) * TWO_PI,
        scale,
        blocks: chosen.blocks,
        radiusM: (chosen.radiusM ?? 0) * scale,
      });
    }
  }
  return out;
}
