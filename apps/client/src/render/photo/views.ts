/**
 * M6.2 photo mode presets: the fixed viewpoints of the polish loop (docs/milestones/M6.2.md §17).
 * Owner W4. Coordinates come from the world bible (docs/world/greenhollow-world.md); `look` uses
 * the heading convention (0 = +z/south, 90 = +x/east, 180 = north, 270 = west), `tilt` = degrees
 * the camera looks down, `time` 0–1 (0 = midnight). Changing a preset changes the judged shot:
 * only adjust when the world moved, and say so in the review.
 *
 * M6.3 (docs/milestones/M6.3.md §12): fifteen views of Kotvín and the coast; `kotvin_aerial` is the
 * budget view. Owner of the new ones: W4.
 *
 * M6.4 (docs/milestones/M6.4.md §14): twelve views of Slaniska, Vraní útesy, the hills between the old land and the
 * coast and the bridge at the lake.
 */
import type { WeatherKind } from '@ronnage/content-schema';

export interface PhotoView {
  /** One line: what the shot must show (for the judge). */
  readonly subject: string;
  readonly x: number;
  readonly z: number;
  /** Look-at height above terrain (m, default 1.5). */
  readonly h?: number;
  readonly look: number;
  readonly tilt: number;
  readonly dist: number;
  readonly fov?: number;
  readonly time: number;
  readonly weather?: WeatherKind;
  readonly figure?: 'walk' | 'idle' | 'run' | 'none';
  /** M6.3: a walking or running figure moves on the spot, so the shot does not depend on load time. */
  readonly hold?: boolean;
  readonly ui?: 'atlas';
  /** P1: how high the sea stands (0–1), where the light on the chain is (0–1), whether the current runs home. */
  readonly tide?: number;
  readonly wave?: number;
  readonly rising?: boolean;
  /** P2 to P5: `foes=`, `air=` and the parameters of `photo-shoals.ts` as one query. */
  readonly foes?: string;
  readonly air?: 'lit' | 'fog';
  readonly shoals?: string;
}

/** Extent of the photo zone `zone.greenhollow` (m): the clamp of `x` and `z` in the URL. */
export const PHOTO_ZONE_SIZE_M = { width: 1024, depth: 2048 } as const;

export const PHOTO_VIEWS = {
  lipovec_noon: {
    subject:
      'Lipovec at midday: walls, market, waystone, the valley and the waterfall in the north',
    x: 78,
    z: 118,
    look: 160,
    tilt: 20,
    dist: 85,
    time: 0.5,
  },
  vista_valley: {
    subject:
      'From the heath viewpoint over the old valley: ruin tower, Lipovec, snowy peaks behind',
    x: 236,
    z: 262,
    h: 4,
    look: 215,
    tilt: 14,
    dist: 120,
    time: 0.62,
  },
  dusk_forest_morning: {
    subject: 'Dark fir forest in morning fog, light shafts, the giant fir rising above',
    x: 715,
    z: 150,
    h: 3,
    look: 146,
    tilt: 9,
    dist: 32,
    time: 0.28,
    weather: 'fog',
  },
  lake_sunset: {
    subject:
      'Shining lake at sunset from the east shore: islet with the stag statue, Rákosná behind',
    x: 560,
    z: 456,
    look: 270,
    tilt: 8,
    dist: 110,
    // W4: 0.737 instead of 0.755 - with the sun path of §11.2 (set at 0.75) the sun is still 4° up
    // behind the western ridge and its glitter path crosses the lake; at 0.755 it had set.
    time: 0.737,
  },
  ash_waste_camp: {
    subject:
      'Level 16–20 ash waste: palisade camp, ember cracks, the Black Watch tower on its cliff',
    x: 820,
    z: 720,
    h: 6,
    look: 210,
    tilt: 15,
    dist: 95,
    time: 0.7,
  },
  resin_gate_pass: {
    subject: 'Mountain pass: road through the Resin Gate gap in the ridge, cliffs both sides',
    x: 560,
    z: 140,
    h: 4,
    look: 90,
    tilt: 10,
    dist: 70,
    time: 0.42,
  },
  white_ribbon: {
    subject: 'Highland gorge: White Ribbon waterfall from the massif, spray and rainbow, snow caps',
    x: 885,
    z: 470,
    h: 10,
    look: 90,
    tilt: 8,
    dist: 120,
    time: 0.64,
  },
  rakosna_night: {
    subject: 'Night: Rákosná lanterns and windows reflected on the lake, moonlight, fireflies',
    x: 392,
    z: 404,
    look: 225,
    tilt: 18,
    dist: 55,
    time: 0.02,
  },
  road_walk: {
    subject: 'Player-eye view: a character walking east on the old trade road past the Linden Gate',
    x: 300,
    z: 134,
    h: 1.6,
    look: 90,
    tilt: 6,
    dist: 6,
    fov: 55,
    time: 0.45,
    figure: 'walk',
  },
  atlas: {
    subject: 'World atlas UI: painted map of the whole 1 km world with regions, roads, waystones',
    x: 512,
    z: 512,
    look: 180,
    tilt: 60,
    dist: 400,
    time: 0.5,
    ui: 'atlas',
  },
  // --- M6.3 (docs/milestones/M6.3.md §12) ---
  kotvin_vista: {
    subject: 'From the pass: town, bay and horizon, the lighthouse on the left',
    x: 520,
    z: 1290,
    look: 0,
    tilt: 14,
    dist: 230,
    time: 0.68,
  },
  kotvin_arrival: {
    subject: 'What a player sees first after the stone: anchor fountain, flower cart, stalls, inn',
    x: 511,
    z: 1303,
    h: 1.6,
    look: 70,
    tilt: 14,
    dist: 13,
    fov: 55,
    time: 0.62,
    figure: 'idle',
  },
  kotvin_market: {
    subject: 'The square: town hall with its clock tower, anchor, stalls, waystone',
    x: 520,
    z: 1306,
    look: 200,
    tilt: 16,
    dist: 34,
    time: 0.5,
  },
  kotvin_street: {
    subject: 'Dense street behind the north gate: jetties, signs, house fronts',
    x: 520,
    z: 1262,
    h: 1.6,
    look: 0,
    tilt: 5,
    dist: 7,
    fov: 55,
    time: 0.42,
    figure: 'walk',
    hold: true,
  },
  kotvin_lane: {
    subject: 'Rybí: a narrow lane between two rows of fronts, light and shadow, the sea at its end',
    x: 559,
    z: 1330,
    h: 1.6,
    look: 0,
    tilt: 6,
    dist: 8,
    fov: 55,
    time: 0.42,
    figure: 'walk',
    hold: true,
  },
  kotvin_harbor_sunset: {
    subject:
      'The harbour at sunset: peach sky in the water, the path of the sun, first lamps and windows',
    x: 545,
    z: 1411,
    look: 255,
    tilt: 6.5,
    dist: 37,
    // Art review, round 3: towards the sun, 5° above the ridge (was 0.7, looking away from it).
    time: 0.728,
  },
  kotvin_harbor_night: {
    subject: 'Night harbour: lit windows, lamps, reflections',
    x: 540,
    z: 1396,
    look: 215,
    tilt: 12,
    dist: 60,
    time: 0.02,
  },
  kotvin_smithy: {
    subject: 'Smithy with the forge fire at dusk',
    x: 499.5,
    z: 1318.5,
    h: 1.5,
    look: 270,
    tilt: 12,
    dist: 14,
    time: 0.79,
  },
  kotvin_temple: {
    subject: 'Temple and its lantern garden in the morning',
    x: 466,
    z: 1292,
    h: 7.4,
    look: 235,
    tilt: 7,
    dist: 27,
    time: 0.35,
  },
  kotvin_aerial: {
    subject: 'The whole walled town from above, no grid look (budget view)',
    x: 524,
    z: 1316,
    look: 160,
    tilt: 42,
    dist: 230,
    time: 0.55,
  },
  kotvin_bridge: {
    subject: 'Stone bridge over the Stříbrnice, river gate and walls',
    x: 632,
    z: 1308,
    look: 270,
    tilt: 9,
    dist: 42,
    time: 0.62,
  },
  raven_beacon: {
    subject: 'Lighthouse with its beam in the rain, waves below the rock',
    x: 704,
    z: 1438,
    h: 11,
    look: 26,
    tilt: 5,
    dist: 66,
    time: 0.752,
    weather: 'rain',
  },
  silver_falls: {
    subject: 'Waterfall from the border ridge, the source of the Stříbrnice',
    x: 640,
    z: 1074,
    look: 180,
    tilt: 8,
    dist: 45,
    time: 0.45,
  },
  sea_horizon: {
    subject: 'End of the pier: open sea, far islands, no edge or seam',
    x: 516,
    z: 1438,
    h: 1.6,
    look: 0,
    tilt: 4,
    dist: 9,
    time: 0.3,
    figure: 'idle',
  },
  atlas_south: {
    subject: 'World atlas UI in 2:3 with the coast',
    x: 520,
    z: 1300,
    look: 180,
    tilt: 60,
    dist: 400,
    time: 0.5,
    ui: 'atlas',
  },
  salt_pans: {
    subject:
      'Solné pánve at sunset: every basin another colour, the sun in the brine, heaps of salt',
    x: 98,
    z: 1290,
    look: 270,
    tilt: 11,
    dist: 70,
    time: 0.735,
  },
  solnicky: {
    subject: 'Solničky in the morning: houses, square, racks and carts, the flats behind',
    x: 170,
    z: 1246,
    look: 200,
    tilt: 18,
    dist: 46,
    time: 0.33,
  },
  tide_flats: {
    subject: 'Slaniska: white crust, creeks that shine like the sky, driftwood trees, the village',
    x: 225,
    z: 1330,
    look: 300,
    tilt: 16,
    dist: 40,
    time: 0.42,
  },
  wreck_bludice: {
    subject: 'The Bludice on the beach: ribs, red rails, the open sea behind',
    x: 219,
    z: 1446,
    look: 205,
    tilt: 17,
    dist: 28,
    time: 0.4,
  },
  crow_cliffs: {
    subject: 'Vraní útesy: the plateau, Podmajáčí, the lighthouse and the sea',
    x: 860,
    z: 1400,
    look: 320,
    tilt: 14,
    dist: 110,
    time: 0.5,
  },
  podmajaci: {
    subject: 'Podmajáčí from the way to the ring: net racks, boats on land, lighthouse',
    x: 784,
    z: 1360,
    look: 330,
    tilt: 25,
    dist: 62,
    time: 0.45,
  },
  raven_ring: {
    subject: 'Vraní kruh: seven sheaves of basalt columns, ravens, sea',
    x: 947,
    z: 1399,
    look: 20,
    tilt: 15,
    dist: 34,
    time: 0.44,
  },
  storm_cape: {
    subject: 'The burnt ground of Bouřný tur between split trees over the sea',
    x: 968,
    z: 1472,
    look: 330,
    tilt: 28,
    dist: 44,
    time: 0.6,
  },
  join_west: {
    subject:
      'Olšový průlaz from above: the alder wood runs out into the flats, nobody sees an old edge',
    x: 180,
    z: 1040,
    look: 0,
    tilt: 35,
    dist: 260,
    time: 0.45,
  },
  join_middle: {
    subject: 'The hills between the barrow vale and Kotvín from above',
    x: 400,
    z: 1030,
    look: 180,
    tilt: 40,
    dist: 300,
    time: 0.45,
  },
  join_east: {
    subject: 'Popelný průsmyk: ash, road, green cliffs and Kotvín in the distance',
    x: 831,
    z: 1040,
    look: 0,
    tilt: 18,
    dist: 70,
    time: 0.42,
  },
  lake_bridge: {
    subject: 'Bridge over the outflow of the lake: boards across, railings, water beside them',
    x: 400,
    z: 459,
    look: 20,
    tilt: 18,
    dist: 17,
    time: 0.42,
  },
  // --- P1 (docs/milestones/T1.md §7.4) ---
  tide_over: {
    subject:
      'The shoals from above: gullies, dunes, at high water islands (`tide=1`), no seam to the sea',
    x: 370,
    z: 1770,
    look: 0,
    tilt: 40,
    dist: 440,
    time: 0.42,
  },
  tide_wreck: {
    subject: 'The first link beside the Bludice: „what is that?“',
    x: 250,
    z: 1450,
    look: 22,
    tilt: 11,
    dist: 20,
    time: 0.42,
  },
  tide_brodec: {
    subject: 'Brodec: boats on the sand, at high water (`tide=1`) afloat; budget at x 420, z 1668',
    x: 420,
    z: 1700,
    look: 150,
    tilt: 14,
    dist: 48,
    time: 0.42,
  },
  tide_coming: {
    subject: 'The water comes: its edge with foam, the lane between the rods',
    x: 392,
    z: 1716,
    look: -35,
    tilt: 13,
    dist: 26,
    time: 0.42,
    tide: 0.55,
    rising: true,
  },
  tide_chain_night: {
    subject: 'The light on the chain, foam that glows',
    x: 396,
    z: 1700,
    look: -35,
    tilt: 14,
    dist: 34,
    time: 0.95,
    tide: 0.5,
    wave: 0.42,
  },
  tide_pier_night: {
    subject: 'The light seen from the west pier of Kotvín',
    x: 471,
    z: 1437,
    look: -38,
    tilt: 4,
    dist: 9,
    time: 0.93,
    tide: 0.2,
    wave: 0.72,
  },
  tide_pier_day: {
    subject: 'Humps on the horizon, open sea, islands',
    x: 476,
    z: 1437,
    look: -30,
    tilt: 6,
    dist: 9,
    time: 0.42,
  },
  tide_low_angle: {
    subject: 'The sheet of water nearly from the side',
    x: 300,
    z: 1590,
    look: -60,
    tilt: 4,
    dist: 10,
    time: 0.42,
    tide: 1,
  },
  tide_meadow: {
    subject: 'Lodní louka: hulls and boats on the sand',
    x: 204,
    z: 1772,
    look: -12,
    tilt: 13,
    dist: 26,
    time: 0.36,
  },
  tide_stone: {
    subject: 'The pool, the stone, links that all lie',
    x: 336,
    z: 1928,
    look: 30,
    tilt: 14,
    dist: 22,
    time: 0.4,
  },
  tide_end: {
    subject: 'The way home from the last dune',
    x: 320,
    z: 1978,
    look: 165,
    tilt: 8,
    dist: 18,
    time: 0.4,
    tide: 1,
  },
  tide_cliffs: {
    subject: 'From Vraní útesy: the whole land, no mountains in the water',
    x: 800,
    z: 1478,
    look: -50,
    tilt: 10,
    dist: 18,
    time: 0.42,
  },
  // --- P2 to P5 (docs/milestones/T2.md §7.4) ---
  shoal_tenants: {
    subject: 'Dvorek: crabs in what the sea lost; budget with everybody at home',
    ...{ x: 372, z: 1772, look: 20, tilt: 16, dist: 15, time: 0.42 },
    foes: 'bucket_crab,tenant_crab,bucket_cousin,bucket_crab,tenant_crab',
  },
  shoal_landlord: {
    subject: 'Pan domácí with the cabin of the Bludice on his back (`time=0.93` = at night)',
    ...{ x: 436, z: 1796, look: 160, tilt: 12, dist: 20, h: 2.5, time: 0.42 },
    foes: 'landlord',
  },
  shoal_landlord_pier: {
    subject: 'His lamp from the west pier of Kotvín, 350 m away',
    ...{ x: 478, z: 1437, look: -8, tilt: 4, dist: 9, time: 0.93, tide: 1 },
    shoals: 'far=1',
  },
  shoal_cabin: {
    subject: 'Somebody sleeps under the cabin (`cabin=2` = he comes up)',
    ...{ x: 312, z: 1692, look: 200, tilt: 14, dist: 15, time: 0.42 },
    shoals: 'cabin=1',
  },
  shoal_word: {
    subject: 'The stone Zpátky calls the sea back (`heat=0`, `0.5`, `1`)',
    ...{ x: 346, z: 1944, look: 190, tilt: 17, dist: 26, h: 2, time: 0.42 },
    shoals: 'word=fight',
  },
  shoal_pojd: {
    subject: '„Pojď.“: the sea stops at the feet',
    ...{ x: 346, z: 1943, look: 190, tilt: 24, dist: 15, time: 0.42, figure: 'idle' },
    shoals: 'word=said',
  },
  shoal_lamps: {
    subject: 'The two lamps beside Dvorek, joined while both burn',
    ...{ x: 436, z: 1778, look: 170, tilt: 13, dist: 32, time: 0.93 },
    shoals: 'lamps=2',
  },
  shoal_lights: {
    subject: 'The string over the sea from the west pier of Kotvín (`lights=3`, `8`, `9`)',
    ...{ x: 478, z: 1437, look: -30, tilt: 4, dist: 9, time: 0.93, tide: 1 },
    shoals: 'lights=9',
  },
  shoal_fog: {
    subject: 'After the boat was dragged away: fog over the shoals, 60 m to see',
    ...{ x: 400, z: 1728, look: -20, tilt: 12, dist: 20, time: 0.42 },
    air: 'fog',
  },
} as const satisfies Record<string, PhotoView>;

export type PhotoViewName = keyof typeof PHOTO_VIEWS;
