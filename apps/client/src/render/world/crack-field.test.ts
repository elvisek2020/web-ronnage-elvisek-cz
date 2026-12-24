import { existsSync, readFileSync } from 'node:fs';
import type { GroundType, ZoneScene } from '@ronnage/content-schema';
import { CRATER } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import {
  bakeCrackField,
  crackDistance,
  crackGlow,
  showCracks,
  TERRAIN_CRACKS_BOX,
} from './crack-field';
import { decodeGround, type GroundField } from './ground-palette';

const PALETTE: GroundType[] = ['ash', 'ember'];
const field = (...lines: string[]): GroundField => ({
  cols: lines[0]?.length ?? 0,
  rows: lines.length,
  cellSize: 1,
  palette: PALETTE,
  cells: Uint8Array.from(lines.join(''), (sign) => (sign === '#' ? 1 : 0)),
});
/** What the eye takes for glowing, and the light on the crust beside a crack. */
const GLOWS = 0.2;
const HALO = 0.13;

describe('cracks of the waste (M4.18): what glows is what burns', () => {
  it('runs through every cell without a gap and is dark beside it', () => {
    const ground = field(
      '..........',
      '.##.......',
      '...##.....',
      '.....#....',
      '......##..',
      '..........',
    );
    const cracks = bakeCrackField(ground);
    if (!cracks) throw new Error('no cracks');
    // Halfway between two cells that touch only at a corner.
    expect(crackGlow(crackDistance(cracks, 3, 2))).toBeGreaterThan(GLOWS);
    expect(crackGlow(crackDistance(cracks, 6, 4))).toBeGreaterThan(GLOWS);
    expect(crackGlow(crackDistance(cracks, 3.5, 4.5), -1)).toBeLessThan(HALO);
    expect(crackGlow(crackDistance(cracks, 40, 40), -1)).toBeLessThan(0.01);
  });

  it('a map without cracks costs nothing', () => {
    expect(bakeCrackField(field('....', '....'))).toBeNull();
    showCracks(field('....', '....'))();
    expect(TERRAIN_CRACKS_BOX.value.z).toBe(0);
    const hide = showCracks(field('.#..', '....'));
    expect(TERRAIN_CRACKS_BOX.value.z).toBeGreaterThan(0);
    hide();
    expect(TERRAIN_CRACKS_BOX.value.z).toBe(0);
  });
});

const BUNDLE_URL = new URL('../../../../../content/dist/content.bundle.json', import.meta.url);

describe.skipIf(!existsSync(BUNDLE_URL))('on the real map', () => {
  const load = () => {
    const bundle = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as {
      maps: Record<string, ZoneScene>;
    };
    const ground = decodeGround(bundle.maps['map.greenhollow'] as ZoneScene);
    const cracks = bakeCrackField(ground);
    if (!cracks) throw new Error('no cracks');
    return { ground, cracks, ember: ground.palette.indexOf('ember') };
  };

  it('the middle of every cell that burns glows, nothing glows farther than 0.8 m from one', () => {
    const { ground, cracks, ember } = load();
    const { cols, rows, cells } = ground;
    const burns = (x: number, z: number) => cells[Math.floor(z) * cols + Math.floor(x)] === ember;
    /** The floor of the crater has its own net (`crater-net.ts`). */
    const own = (x: number, z: number) =>
      Math.hypot(x - CRATER.x, z - CRATER.z) < CRATER.floorRadius;
    let darkest = 1;
    let checked = 0;
    let farthest = 0;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const [x, z] = [col + 0.5, row + 0.5];
        if (burns(x, z)) {
          checked++;
          darkest = Math.min(darkest, crackGlow(crackDistance(cracks, x, z), 1));
        }
      }
    }
    for (let z = cracks.z; z < cracks.z + cracks.depth; z += 0.5) {
      for (let x = cracks.x; x < cracks.x + cracks.width; x += 0.5) {
        if (own(x, z) || crackGlow(crackDistance(cracks, x, z), -1) <= HALO) continue;
        let near = Infinity;
        for (let r = Math.floor(z) - 2; r <= Math.floor(z) + 2; r++) {
          for (let c = Math.floor(x) - 2; c <= Math.floor(x) + 2; c++) {
            if (!burns(c + 0.5, r + 0.5)) continue;
            const dx = Math.max(c - x, 0, x - c - 1);
            const dz = Math.max(r - z, 0, z - r - 1);
            near = Math.min(near, Math.hypot(dx, dz));
          }
        }
        farthest = Math.max(farthest, near);
      }
    }
    expect(checked).toBeGreaterThan(1000);
    expect(darkest).toBeGreaterThan(GLOWS / 2);
    expect(farthest).toBeLessThan(0.8);
  });

  it('takes about a megabyte', () => {
    expect(load().cracks.data.length).toBeLessThan(1.4 * 1024 * 1024);
  });
});
