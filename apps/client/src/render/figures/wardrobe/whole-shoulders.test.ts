/**
 * The first clothes are one layer over the shoulders. The game looks from above, and the inside of cloth is never drawn: where a triangle is missing or a
 * fold turned over, the ground shows through the figure (29 December 2026 on both shoulders of the warden).
 */
import { type Mesh, Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { inClip } from './posed-fixture';
import { hasContent } from './shipped-fixture';

/** Distance of the lines of sight (m); how far round the joint they go and how wide the collar is, as shares of the way from the shoulder to the neck. */
const STEP_M = 0.01;
const ROUND = 0.45;
const COLLAR = 0.62;
/** How much may stand open on one shoulder (cm²): a fold in the arm pit, with the mage the wide neck of the mantle. With the holes it was up to 27 and 23. */
const MOST_CM2 = { 'class.warden': 8, 'class.rune_mage': 18 } as const;
/** Nearer than this behind the inside of cloth there is other cloth: a seam, not a hole (m). */
const SEAM_M = 0.012;

/** Area (cm²) round the top of a shoulder where a camera at `degrees`, 45° above, meets the inside of the cloth first. */
function openAt(cloth: Mesh, shoulder: Vector3, neck: Vector3, degrees: number): number {
  const turn = (degrees * Math.PI) / 180;
  const view = new Vector3(-Math.sin(turn), -1, -Math.cos(turn)).normalize();
  const across = new Vector3().crossVectors(view, new Vector3(0, 1, 0)).normalize();
  const up = new Vector3().crossVectors(across, view);
  // Above the joint: under it the lowered arm hides the pit.
  const middle = shoulder.clone().setY(shoulder.y + 0.03);
  const far = Math.hypot(neck.x - shoulder.x, neck.z - shoulder.z);
  const round = ROUND * far;
  let lines = 0;
  for (let x = -round; x <= round; x += STEP_M) {
    for (let y = -0.03; y <= round; y += STEP_M) {
      const eye = middle.clone().addScaledVector(across, x).addScaledVector(up, y);
      const met = new Raycaster(eye.addScaledVector(view, -1), view).intersectObject(cloth);
      const seen = met.find(({ face }) => face!.normal.dot(view) < 0);
      // The opening of the collar is no hole, the neck of the wearer fills it.
      if (!met[0] || met[0] === seen || met[0].point.distanceTo(neck) < COLLAR * far) continue;
      if ((seen?.distance ?? Infinity) > met[0].distance + SEAM_M) lines += 1;
    }
  }
  return lines * (STEP_M * 100) ** 2;
}

describe.skipIf(!hasContent)('the first clothes from above', () => {
  const MOMENTS = [
    ['idle', [0.1]],
    ['run', [0, 0.25, 0.5, 0.75]],
    ['attack', [0.3, 0.6, 0.8]],
  ] as const;
  const EVERYBODY = (['class.warden', 'class.rune_mage'] as const).flatMap((cls) =>
    ['sturdy', 'slender'].map((body) => [cls, body] as const),
  );

  it.each(EVERYBODY)(
    '%s, %s: nobody looks into a shoulder',
    async (cls, body) => {
      for (const [clip, shares] of MOMENTS) {
        const worn = ['quilted_vest', 'wool_trousers'] as const;
        await inClip(cls, body, worn, clip, shares, (cloth, _, at, share) => {
          for (const side of ['l', 'r']) {
            for (let degrees = 0; degrees < 360; degrees += 60) {
              const open = openAt(cloth, at(`upperarm_${side}`), at('neck_01'), degrees);
              expect(open, `${clip} ${share} ${side} ${degrees}`).toBeLessThanOrEqual(
                MOST_CM2[cls],
              );
            }
          }
        });
      }
    },
    60_000,
  );
});
