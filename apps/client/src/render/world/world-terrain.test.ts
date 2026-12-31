/** What the pieces of the near ground are put together into: which shader a tile gets, and when it is drawn. */
import { encodeGroundRuns, type ZoneScene } from '@ronnage/content-schema';
import { ShaderLib, type Material, type Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { hillsScene } from '../scene-fixture';
import { VOLCANO_RECT } from './crater-net';
import { fakeAtmosphereUniforms } from './fake-uniforms';
import { createTerrainHeights } from './terrain-heights';
import { LAND_ORDER, TERRAIN_TILE_M, tileBurns } from './terrain-tiles';
import { createWorldTerrain } from './world-terrain';

/** A flat meadow as large as the old land, so the place of the volcano lies in it. */
function meadow(): ZoneScene {
  const { height: _height, biome: _biome, ...hills } = hillsScene();
  const size = 1024;
  const runs = encodeGroundRuns(new Array<number>(size * size).fill(0));
  return {
    ...hills,
    width_m: size,
    depth_m: size,
    ground: { cell_size_m: 1, cols: size, rows: size, palette: ['grass'], runs },
    props: [],
  };
}

describe('the near ground of the world', () => {
  const heights = createTerrainHeights(meadow());
  const around = (x: number, z: number, terrain: 'flat' | 'textured') => {
    const world = createWorldTerrain(heights, {
      uniforms: fakeAtmosphereUniforms(),
      assets: null,
      environment: null,
    });
    world.setQuality({ terrain, terrainDetailM: 100 });
    while (world.update(x, z));
    const tile = (tx: number, tz: number) =>
      world.group.getObjectByName(`terrain:tile:${tx},${tz}`) as Mesh | undefined;
    return {
      world,
      tile,
      at: (a: number, b: number) => tile((a / TERRAIN_TILE_M) | 0, (b / TERRAIN_TILE_M) | 0),
    };
  };
  /** Whether the shader of a tile can draw the fire. */
  const burns = (mesh: Mesh | undefined) => {
    const { vertexShader, fragmentShader } = ShaderLib.lambert;
    const shader = { vertexShader, fragmentShader, uniforms: {} };
    (mesh?.material as Material).onBeforeCompile(shader as never, undefined as never);
    return shader.fragmentShader.includes('uCrater');
  };

  it('gives the fire to every tile the volcano reaches, on every quality, and to no other', () => {
    const [x, z] = [VOLCANO_RECT.x0 + 4, (VOLCANO_RECT.z0 + VOLCANO_RECT.z1) / 2];
    for (const terrain of ['flat', 'textured'] as const) {
      const { world, at, tile } = around(x, z, terrain);
      const [burning, cold] = [at(x, z), at(x - 2 * TERRAIN_TILE_M + 8, z)];
      expect(
        tileBurns(Math.floor(x / TERRAIN_TILE_M), Math.floor(z / TERRAIN_TILE_M), [VOLCANO_RECT]),
      ).toBe(true);
      expect(cold, terrain).toBeDefined();
      expect(burns(burning), terrain).toBe(true);
      expect(burns(cold), terrain).toBe(false);
      expect(tile(0, 0)).toBeUndefined();
      world.dispose();
    }
  });

  it('draws the tiles after everything that stands on them, the nearest first, also after a walk', () => {
    const { world, at } = around(100, 100, 'flat');
    const orders = () => [at(100, 100), at(180, 100)].map((mesh) => mesh?.renderOrder as number);
    const [here, there] = orders() as [number, number];
    expect(here).toBeGreaterThan(0);
    expect(there).toBeGreaterThan(here);
    expect(there).toBeLessThan(LAND_ORDER.far);
    while (world.update(190, 100));
    const [left, reached] = orders() as [number, number];
    expect(left).toBeGreaterThan(reached);
    world.dispose();
  });
});
