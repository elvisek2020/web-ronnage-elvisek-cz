/**
 * The volcano around Popelný kotel on the painted map: black rock with ribs that run down from the ragged crest, old lava,
 * glowing cracks, and a small plume that drifts off to the sea. Pixel by pixel like the rest of `atlas-paint.ts`, from the same
 * function as the mountain in the world (`volcanoLook` of @ronnage/shared). Colours: `atlas-palette.ts`.
 */
import { CRATER, VOLCANO_LOOK, volcanoLook } from '@ronnage/shared';
import type { ZoneScene } from '@ronnage/content-schema';
import { EMBER_GLOW, INK, VOLCANO_INK, type Rgb } from './atlas-palette';

/** One pixel of the map, changed in place. */
export type Pixel = [r: number, g: number, b: number];

export interface VolcanoPaint {
  /** The rock at (x, z), `h` metres high; `shade` = light of the relief there (1 = level ground). */
  ground(pixel: Pixel, x: number, z: number, h: number, shade: number): void;
  /** Smoke over everything that is painted. */
  plume(pixel: Pixel, x: number, z: number): void;
  /** Whether either of them has something to say in this row. */
  touches(z: number): boolean;
}

type Noise = (x: number, z: number, salt: number) => number;

/** Clouds of the plume: from the lava heart over the eastern rim (x, z, radius in metres). */
const PLUME: readonly (readonly [x: number, z: number, radius: number])[] = [
  [922, 936, 4.5],
  [928, 931, 6.5],
  [936, 929, 8],
  [943, 923, 9],
  [952, 924, 10],
  [959, 916, 11],
  [969, 917, 11.5],
  [975, 907, 11.5],
  [985, 906, 10],
  [991, 896, 9],
];
const PLUME_BOX = { x0: 910, x1: 1006, z0: 884, z1: 948 } as const;

const mix = (pixel: Pixel, to: Rgb, a: number): void => {
  if (a <= 0) return;
  pixel[0] += (to[0] - pixel[0]) * a;
  pixel[1] += (to[1] - pixel[1]) * a;
  pixel[2] += (to[2] - pixel[2]) * a;
};
const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(Math.max((v - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Null where the map has no such crater (tests, other zones). */
export function volcanoPaintOf(
  scene: ZoneScene,
  isAsh: (x: number, z: number) => boolean,
  noise: Noise,
): VolcanoPaint | null {
  const { reach, foot, crest } = VOLCANO_LOOK;
  if (scene.width_m < CRATER.x + reach / 2 || scene.depth_m < CRATER.z + reach) return null;
  if (!isAsh(CRATER.x, CRATER.z)) return null;
  const look = { basalt: 0, stream: 0, vein: 0 };
  return {
    touches: (z) => Math.abs(z - CRATER.z) < reach,
    ground(pixel, x, z, h, shade) {
      const dx = x - CRATER.x;
      const dz = z - CRATER.z;
      const r = Math.hypot(dx, dz);
      if (r >= reach) return;
      // The floor is a little charred, not more: the name of the place stands on it.
      if (r < CRATER.floorRadius)
        mix(pixel, VOLCANO_INK.floor, 0.16 * (1 - smooth(24, CRATER.floorRadius + 1, r)));
      volcanoLook(x, z, look);
      if (look.basalt > 0 || look.stream > 0) {
        // Ribs: strokes that run down the face, thinner and paler towards the foot.
        const angle = Math.atan2(dz, dx);
        const stroke =
          noise(angle * 13 + 40, r / 34, 71) * 0.6 + noise(angle * 31 + 90, r / 18, 72) * 0.4;
        const face =
          smooth(CRATER.floorRadius, CRATER.floorRadius + 5, r) *
          (1 - smooth(foot - 1, foot + 9, r));
        // Harder light than the painted hills have: one side of the mountain lies in shadow.
        const light = shade < 1 ? 1 - 1.35 * (1 - shade) : 1 + 1.9 * (shade - 1);
        const lit = 1 + (stroke - 0.5) * 0.85 * face;
        const tone = Math.min(1.7, Math.max(0.42, light * lit));
        const rock: Pixel = [...VOLCANO_INK.rock];
        mix(rock, VOLCANO_INK.scoria, 0.75 * smooth(52, 78, h + 14 * (stroke - 0.5)));
        mix(rock, VOLCANO_INK.stream, look.stream);
        // A pale edge along the crest, so the ragged mouth reads at any zoom.
        mix(
          rock,
          VOLCANO_INK.crest,
          0.55 * Math.max(0, 1 - Math.abs(r - crest + 1.5 - 3 * (stroke - 0.5)) / 1.5),
        );
        mix(
          pixel,
          [rock[0] * tone, rock[1] * tone, rock[2] * tone],
          Math.max(look.basalt * 0.94, look.stream * 0.8),
        );
        // The ink of its foot.
        mix(
          pixel,
          INK,
          0.3 * look.basalt * Math.max(0, 1 - Math.abs(r - foot - 1 - 2 * (stroke - 0.5)) / 1.1),
        );
      }
      if (look.vein < 2.6) {
        mix(pixel, EMBER_GLOW, 0.3 * (1 - look.vein / 2.6));
        if (look.vein < 0.75) {
          // Crust on the pool, a bare line where the vein is thin.
          const crust = look.vein < 0.02 ? smooth(0.35, 0.62, noise(x / 1.7, z / 1.7, 75)) : 0;
          mix(pixel, VOLCANO_INK.vein, 0.95 * (1 - smooth(0.25, 0.75, look.vein)));
          mix(pixel, VOLCANO_INK.crust, 0.75 * crust);
        }
      }
    },
    plume(pixel, x, z) {
      if (x < PLUME_BOX.x0 || x > PLUME_BOX.x1 || z < PLUME_BOX.z0 || z > PLUME_BOX.z1) return;
      let clear = 1;
      let shaded = 0;
      let weight = 0;
      const ragged = noise(x / 5, z / 5, 73) * 0.7 + noise(x / 2.1, z / 2.1, 74) * 0.3;
      for (const [cx, cz, radius] of PLUME) {
        const edge = radius * (0.72 + 0.62 * ragged);
        const inside = 1 - smooth(0.62, 1.05, Math.hypot(x - cx, z - cz) / edge);
        if (inside === 0) continue;
        clear *= 1 - inside;
        // Light from the north-west like the relief: the lower right of every cloud lies in its own shade.
        shaded += inside * smooth(-0.5, 1.1, (0.7 * (x - cx + (z - cz))) / radius);
        weight += inside;
      }
      const body = 1 - clear;
      const low = weight > 0 ? (shaded / weight) * (0.55 + 0.6 * ragged) : 0;
      if (body === 0) return;
      const fade = 1 - 0.55 * smooth(950, PLUME_BOX.x1, x);
      const smoke: Pixel = [...VOLCANO_INK.smoke];
      mix(smoke, VOLCANO_INK.smokeShade, low);
      mix(pixel, smoke, 0.8 * body * fade);
    },
  };
}
