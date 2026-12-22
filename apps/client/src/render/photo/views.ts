/**
 * M6.2 photo mode presets: the fixed viewpoints of the polish loop (docs/milestones/M6.2.md §17).
 * Owner W4. Coordinates come from the world bible (docs/world/greenhollow-world.md); `look` uses
 * the heading convention (0 = +z/south, 90 = +x/east, 180 = north, 270 = west), `tilt` = degrees
 * the camera looks down, `time` 0–1 (0 = midnight). Changing a preset changes the judged shot:
 * only adjust when the world moved, and say so in the review.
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
  readonly ui?: 'atlas';
}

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
} as const satisfies Record<string, PhotoView>;

export type PhotoViewName = keyof typeof PHOTO_VIEWS;
