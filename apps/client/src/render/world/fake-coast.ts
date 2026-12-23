/**
 * Test helper (M6.3): a small coast, 192 × 160 m at 1 m ground cells with a 4 m height field. Not used
 * by the app.
 *
 * - sea south of z 90 (bed down to −6 m) between a cliff (x < 12, rock) and the eastern zone edge;
 * - sandy beach z 82–90; a quay (`cobble`, x 60–100, straight down into deep water) with a pier
 *   (`boardwalk`, x 78–82, z 90–112, deck at −0.8 m);
 * - a river (x 140–147) from z 16 into the sea; a field x 20–60, z 36–80
 *   (stubble, cabbage and wheat, `cropAt`).
 */
import {
  GROUND_TYPES,
  encodeGroundRuns,
  type GroundType,
  type ZoneScene,
} from '@ronnage/content-schema';
import { encodeHeightField } from '../scene-fixture';

export const COAST = { width: 192, depth: 160, shoreZ: 90, cliffX: 12 } as const;

export function coastGround(x: number, z: number): GroundType {
  if (x < COAST.cliffX) return 'rock';
  if (x >= 78 && x < 82 && z >= COAST.shoreZ && z < 112) return 'boardwalk';
  if (z >= COAST.shoreZ) return 'water';
  if (x >= 140 && x < 147 && z >= 16) return 'water';
  if (x >= 60 && x < 100 && z >= 70) return 'cobble';
  if (z >= 82) return 'sand';
  if (x >= 20 && x < 60 && z >= 36 && z < 80) return 'field';
  return 'grass';
}

function coastHeight(x: number, z: number): number {
  if (x < COAST.cliffX) return 30;
  if (x >= 76 && x <= 84 && z > 88 && z <= 112) return -0.8;
  const out = z - COAST.shoreZ;
  if (x >= 60 && x <= 100) return out <= -2 ? 0.4 : Math.min(-1.9, Math.max(-6, -0.7 - 0.14 * out));
  if (out <= -8) return 0.4;
  if (out <= 0) return 0.4 - 1.1 * ((out + 8) / 8);
  return Math.max(-6, -0.7 - 0.14 * out);
}

export function coastScene(): ZoneScene {
  const palette = [...GROUND_TYPES];
  const cells = Array.from({ length: COAST.width * COAST.depth }, (_, i) =>
    palette.indexOf(coastGround(i % COAST.width, Math.floor(i / COAST.width))),
  );
  return {
    id: 'map.coast',
    source: 'coast.tmj',
    width_m: COAST.width,
    depth_m: COAST.depth,
    ground: {
      cell_size_m: 1,
      cols: COAST.width,
      rows: COAST.depth,
      palette,
      runs: encodeGroundRuns(cells),
    },
    spawns: [{ kind: 'player_spawn', name: 'start', x: 80, z: 75 }],
    areas: [],
    props: [],
    height: encodeHeightField(COAST.width / 4 + 1, COAST.depth / 4 + 1, 4, (x, z) =>
      coastHeight(x, z),
    ),
  };
}
