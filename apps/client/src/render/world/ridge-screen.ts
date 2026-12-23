/**
 * M6.3 (docs/modules/client-render-world.md, „Pobřeží“): the border ridge between the old land and the
 * coast is 55–85 m high and only the pass cuts through it, so from one side nothing of the other can be
 * seen. The frustum does not know that: on the square of Kotvín a view to the north drew the lake and all
 * the rivers behind the mountains (82 k triangles), and in the old land the whole town. `RidgeScreen` tells
 * whether a box lies behind the ridge. Exact enough to be invisible: every line from the camera to the box
 * must pass under the lowest crest in its way. Pure maths, nothing allocates per call.
 */

/** The crest runs along the old southern edge, inside this band of z (m). */
const BAND_Z0 = 1000;
const BAND_Z1 = 1048;
const STEP_M = 4;
/** The drawn rock may lie this much lower than the height field (m). */
const RELIEF_M = 4;

export interface ScreenBox {
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
  /** Highest point of it (world height, m). */
  readonly top: number;
}

export interface EyePoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export class RidgeScreen {
  /** Crest height of every column of `STEP_M`, already lowered by `RELIEF_M`. */
  private readonly crest: Float32Array;

  constructor(
    private readonly width: number,
    fieldAt: (x: number, z: number) => number,
  ) {
    this.crest = new Float32Array(Math.floor(width / STEP_M) + 1);
    for (let i = 0; i < this.crest.length; i++) {
      let top = Number.NEGATIVE_INFINITY;
      for (let z = BAND_Z0; z <= BAND_Z1; z += STEP_M) top = Math.max(top, fieldAt(i * STEP_M, z));
      this.crest[i] = top - RELIEF_M;
    }
  }

  /** True when the ridge covers the whole box for an eye at `eye`. */
  hides(eye: EyePoint, box: ScreenBox): boolean {
    const north = eye.z < BAND_Z0 && box.z0 > BAND_Z1;
    const south = eye.z > BAND_Z1 && box.z1 < BAND_Z0;
    if (!north && !south) return false;
    let [from, to, highest] = [Infinity, -Infinity, -Infinity];
    for (let k = 0; k < 8; k++) {
      const x = k & 1 ? box.x1 : box.x0;
      const z = k & 2 ? box.z1 : box.z0;
      const share = ((k & 4 ? BAND_Z1 : BAND_Z0) - eye.z) / (z - eye.z);
      const at = eye.x + (x - eye.x) * share;
      from = Math.min(from, at);
      to = Math.max(to, at);
      highest = Math.max(highest, eye.y + (box.top - eye.y) * share);
    }
    if (from < 0 || to > this.width) return false;
    const last = Math.min(Math.ceil(to / STEP_M), this.crest.length - 1);
    for (let i = Math.floor(from / STEP_M); i <= last; i++) {
      if ((this.crest[i] as number) <= highest) return false;
    }
    return true;
  }
}

/** The screen of a zone that reaches beyond the ridge; null for the others (nothing is hidden). */
export function ridgeScreenOf(
  width: number,
  depth: number,
  fieldAt: (x: number, z: number) => number,
): RidgeScreen | null {
  return depth > BAND_Z1 ? new RidgeScreen(width, fieldAt) : null;
}
