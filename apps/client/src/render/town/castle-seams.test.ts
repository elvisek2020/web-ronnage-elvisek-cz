/**
 * docs/modules/client-castle.md „Kde se zdivo potkává“: no holes in the masonry. The town kit draws one side of every face, so a hole is a place where a camera
 * sees the back of a face first. Lines from cameras round the whole walk through the castle, and many more at the seams the owner saw.
 */
import { CASTLE } from '@ronnage/shared';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { isIn, roomAt } from './castle-cut';
import { cameraOf, feetOf, firstHit, pieces, WALKS, type FirstHit } from './castle-testing';

const { x: CX, z: CZ, court: COURT } = CASTLE;

/** The rock under the court, the moat and its bank, over the court (m): whatever lies under it nobody sees. */
function landUp(x: number, z: number): number {
  if (z < 31) return z > -33 && x > -42 && x < 38 ? 0 : -9;
  if (z < 35) return -1.25 * (z - 31);
  if (z < 43) return -5;
  return z < 47 ? -5 + 0.85 * (z - 43) : -1.6;
}
const isInside = ({ x, y, z }: Vector3): boolean =>
  y < COURT + landUp(x - CX, z - CZ) + 0.2 ||
  // Under a piece as well: what lies there is masonry or a room.
  pieces.some((piece) => [0, 3, 6].some((up) => isIn(piece, x, y + up, z, 0.3)));

/** Shares of lines that meet a back first, and where. */
function backs(
  feet: readonly Vector3[],
  count: number,
  spread: number,
): { readonly lines: number; readonly found: string[] } {
  let seed = 7;
  const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const found: string[] = [];
  let lines = 0;
  for (const focus of feet)
    for (let i = 0; i < count; i++) {
      const camera = cameraOf(focus, chance() * 360, 4 + chance() * 60, 4 + chance() * 18);
      const to = focus.clone();
      to.x += (chance() - 0.5) * 2 * spread;
      to.y += (chance() - 0.5) * 1.5 * spread;
      to.z += (chance() - 0.5) * 2 * spread;
      if (isInside(camera)) continue;
      lines++;
      const meets = (aside: number, up: number) => {
        const [a, b] = [camera, to].map(({ x, y, z }) => new Vector3(x + aside, y + up, z - aside));
        return firstHit(a!, b!, 1.6);
      };
      const isBack = (hit: FirstHit | null): hit is FirstHit =>
        hit !== null && !hit.front && hit.solid && hit.t * camera.distanceTo(to) > 0.6;
      const hit = meets(0, 0);
      if (!isBack(hit)) continue;
      // Wider than a thumb: the edges of two faces never meet to the last bit.
      const wide = [
        [0.03, 0],
        [-0.03, 0],
        [0, 0.03],
        [0, -0.03],
      ].filter(([aside, up]) => isBack(meets(aside!, up!)));
      if (wide.length < 3) continue;
      const on = (t: number) => camera.clone().lerp(to, t);
      const hidden = Array.from({ length: 60 }, (_, k) => on((hit.t * (k + 1)) / 60)).some(
        ({ x, y, z }) => y < COURT + landUp(x - CX, z - CZ),
      );
      const { x, y, z } = on(hit.t);
      if (!hidden && roomAt(on(hit.t)) === null)
        found.push(
          `${hit.id} at ${[x - CX, y - COURT, z - CZ].map((n) => n.toFixed(2)).join(', ')} from ${[camera.x - CX, camera.y - COURT, camera.z - CZ].map((n) => n.toFixed(1)).join(', ')}`,
        );
    }
  return { lines, found };
}

describe('seams of the castle', () => {
  it.each([
    ['the wall and the gate, east (note 5)', [8.1, 28.4]],
    ['the wall and the gate, west', [-8.1, 28.4]],
    ['the bridge at the gate', [0, 32]],
    ['the bridge at the road (note 8)', [0.5, 47.5]],
    ['the stairs and the wall, east', [16.9, 25]],
    ['the stairs and the wall, west', [-16.9, 25]],
    ['the stairs of the tower and the wall', [32, 10.3]],
    ['the top of the tower', [22, 1]],
    ['the way out of the library', [-21.4, -27]],
  ] as const)('%s', (_, [x, z]) => {
    const { found, lines } = backs(
      feetOf(
        [
          [x, z],
          [x, z],
        ],
        1,
      ),
      4000,
      4,
    );
    expect(lines).toBeGreaterThan(1500);
    expect(found.length / lines, found.slice(0, 12).join(' | ')).toBeLessThan(0.0015);
  });

  it('everywhere outside of the rooms', () => {
    const feet = Object.values(WALKS)
      .flatMap((walk) => feetOf(walk, 2))
      .filter((focus) => roomAt(focus) === null);
    const { found, lines } = backs(feet, 150, 8);
    expect(lines).toBeGreaterThan(20_000);
    expect(found.length / lines, found.slice(0, 40).join(' | ')).toBeLessThan(0.001);
  });
});
