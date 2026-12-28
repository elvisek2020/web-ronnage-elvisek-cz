/**
 * H1 (docs/milestones/H1.md, ADR 0102): the rock under the castle Strážov, the very last step of ./heights: the snowy crag over Pobořená
 * brána becomes a level rock with a moat before it. Which cell is open on it says ./castle.
 */
import { CASTLE, CASTLE_LAND } from '@ronnage/shared';
import type { HeightGrid } from './height-grid';

/** Samples of the level rock under walls and court (m). Its cliffs fall over one sample, in the north and west down to the old meadows. */
const ROCK = { x0: 912, z0: 496, x1: 992, z1: 560 } as const;
/** East of the rock the foot of the mountains comes up again, steep on both sides: the next sample is at most this high. */
const EAST = { x: 996, height: 42 } as const;
/** The moat: level under garden and bridge, then rising a little to the east, where the mountain closes it. */
const MOAT = { z0: 564, z1: 572, level: 956, rise: 0.08, x1: 992 } as const;

const MOAT_FLOOR = CASTLE.court + CASTLE.moat;

/** The rock, the moat and the foot of the eastern mountains in the height field. */
export function raiseCastle(grid: HeightGrid): void {
  const { x0, z0, x1, z1 } = CASTLE_LAND;
  grid.forBox(x0, z0, x1, z1, (i, j, x, z) => {
    const was = grid.get(i, j);
    if (z >= ROCK.z0 && z <= ROCK.z1) {
      if (x >= ROCK.x0 && x <= ROCK.x1) grid.set(i, j, CASTLE.court);
      if (x === EAST.x) grid.set(i, j, Math.min(was, EAST.height));
    }
    if (z >= MOAT.z0 && z <= MOAT.z1 && x >= ROCK.x0 && x <= MOAT.x1) {
      const floor = MOAT_FLOOR + MOAT.rise * Math.max(0, x - MOAT.level);
      grid.set(i, j, x <= MOAT.level ? floor : Math.min(was, floor));
    }
  });
}
