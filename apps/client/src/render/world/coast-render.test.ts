/** M6.3: water surface, terrain tiles, grain fields and ground cover on the synthetic coast. */
import { InstancedMesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { cropAt } from '@ronnage/shared';
import { QUALITY_PROFILES } from '../../settings/quality';
import { cropGeometry, cropStands } from './crop-model';
import { buildCropArrays, createCropRows } from './crop-rows';
import { fakeRegistry } from './fake-assets';
import { COAST, coastGround, coastScene } from './fake-coast';
import { fakeCoverModels, fakeEnvironment } from './fake-environment';
import { fakeAtmosphereUniforms } from './fake-uniforms';
import {
  COVER_STRIDE,
  CROP_COVER,
  coverAssets,
  coverCell,
  coverContext,
  coverInstances,
  createGroundCover,
} from './ground-cover';
import { seaFieldOf, seaLevelOf } from './sea-field';
import { createTerrainHeights } from './terrain-heights';
import {
  SUNK_TILE_STEP,
  buildFarArrays,
  buildTileArrays,
  hasFieldShare,
  planTerrainChannels,
  tileUnderSea,
} from './terrain-tiles';
import { wantedTiles } from './world-terrain';
import { DEFAULT_TERRAIN_DETAIL, tileChannels, tileFragmentCode } from './terrain-world-material';
import { WATER_DRIFT, buildWaterArrays, buildWaterBlocks, waterMask } from './water-surfaces';
import { FALL_VIEW_M, createWaterfalls } from './waterfalls';
import { harbourGlsl } from './sea-shader';
import { DEFAULT_WATER_DETAIL, createWorldWaterMaterial } from './water-world-material';

const heights = createTerrainHeights(coastScene());
const sea = seaFieldOf(heights.ground)!;
const level = seaLevelOf(heights.waterLevelAt, heights.ground, sea.openings);

describe('water surface of the coast (M6.3 §3.4)', () => {
  const arrays = buildWaterArrays(heights, waterMask(heights), null, null, null, sea)!;
  const count = arrays.positions.length / 3;

  it('is one plane over the sea, also off quays and cliffs, and drifts uniformly', () => {
    let wet = 0;
    for (let v = 0; v < count; v++) {
      if (arrays.seas![v * 3] !== 1) continue;
      wet++;
      expect(arrays.positions[v * 3 + 1]).toBeCloseTo(level, 5);
      expect(arrays.flows[v * 3]).toBe(0);
      expect(arrays.flows[v * 3 + 1]).toBe(WATER_DRIFT);
      expect(arrays.flows[v * 3 + 2]).toBe(0);
    }
    expect(wet).toBeGreaterThan(200);
  });

  it('covers every sea cell and leaves the planks of the pier dry', () => {
    const covered = new Uint8Array(COAST.width * COAST.depth);
    for (let i = 0; i < arrays.index.length; i += 6) {
      const a = arrays.index[i]! * 3;
      const c = arrays.index[i + 2]! * 3;
      for (let z = arrays.positions[a + 2]!; z < arrays.positions[c + 2]!; z++) {
        for (let x = arrays.positions[a]!; x < arrays.positions[c]!; x++) {
          covered[z * COAST.width + x]!++;
        }
      }
    }
    for (let z = 95; z < COAST.depth; z++) {
      for (let x = 0; x < COAST.width; x++) {
        const type = coastGround(x + 0.5, z + 0.5);
        if (type === 'water') expect(covered[z * COAST.width + x]).toBe(1);
        if (type === 'boardwalk') expect(covered[z * COAST.width + x]).toBe(0);
      }
    }
  });

  it('marks only blocks that touch the sea', () => {
    const blocks = buildWaterBlocks(heights, 16, sea);
    const marked = blocks.filter((block) => block.seas);
    expect(marked.length).toBeGreaterThan(0);
    expect(marked.length).toBeLessThan(blocks.length);
    expect(buildWaterBlocks(heights, 64).every((block) => block.seas === undefined)).toBe(true);
  });

  it('adds the sea to the shader only where it is asked for', () => {
    const compile = (withSea: boolean) => {
      const water = createWorldWaterMaterial(DEFAULT_WATER_DETAIL, {
        uniforms: fakeAtmosphereUniforms(),
        flowMps: 0.12,
        sea: withSea,
      });
      const shader = {
        uniforms: {},
        vertexShader: '#include <common>\n#include <begin_vertex>',
        fragmentShader:
          '#include <common>\n#include <color_fragment>\n#include <normal_fragment_maps>\n#include <lights_fragment_end>\n#include <fog_fragment>',
      };
      water.material.onBeforeCompile(shader as never, undefined as never);
      const key = water.material.customProgramCacheKey();
      water.dispose();
      return { ...shader, key };
    };
    const lake = compile(false);
    const open = compile(true);
    expect(lake.fragmentShader).not.toMatch(/sea[A-Z]/);
    expect(lake.vertexShader).not.toContain('waterSea');
    expect(open.fragmentShader).toContain('seaSwell');
    expect(open.fragmentShader).toContain('ronnageFogScatter');
    expect(open.vertexShader).toContain('attribute vec3 waterSea');
    expect(open.key).not.toBe(lake.key);
    // Beside masonry the water hides the steep bed, off a beach it does not.
    expect(open.fragmentShader).toContain(harbourGlsl('vWaterSea.z'));
  });
});

describe('terrain tiles of the coast', () => {
  const plan = planTerrainChannels(null);

  it('draws the bed off a beach as sand and the deep sea with few triangles', () => {
    // Tile (1, 1) holds the beach and the shallows of x 64–128, z 64–128.
    const tile = buildTileArrays(heights, plan, { tx: 1, tz: 1, step: 1 });
    const stride = 65;
    const red = (x: number, z: number) => tile.colors[((z - 64) * stride + (x - 64)) * 4]!;
    expect(red(120, 94)).toBeGreaterThan(red(120, 124) * 1.8);
    expect(tileUnderSea(heights, 1, 1)).toBe(false);
    expect(tileUnderSea(heights, 0, 0)).toBe(false);
    const sunk = buildTileArrays(heights, plan, { tx: 1, tz: 1, step: SUNK_TILE_STEP });
    expect(sunk.index.length).toBeLessThan(tile.index.length / 30);
  });

  it('hands the share of field ground to the shader and the crops to the flat colours', () => {
    expect(hasFieldShare(plan)).toBe(true);
    const tile = buildTileArrays(heights, plan, { tx: 0, tz: 0, step: 1 });
    const share = (x: number, z: number) => tile.splatB[(z * 65 + x) * 4 + 3]!;
    expect(share(40, 40)).toBe(255);
    expect(share(40, 8)).toBe(0);
    const channels = tileChannels(plan, [], DEFAULT_TERRAIN_DETAIL, 6, () => null);
    const code = tileFragmentCode(channels, DEFAULT_TERRAIN_DETAIL, plan.channelOf.rock);
    expect(code).toContain('vSplatB.w');
    // A full set of eight textures needs the last weight: no field look then, no wrong colours.
    const full = [...channels, ...channels].slice(0, 8);
    expect(tileFragmentCode(full, DEFAULT_TERRAIN_DETAIL, 5)).not.toContain('fieldStrip');
    expect(() => buildFarArrays(heights)).not.toThrow();
  });
});

describe('tile steps of the coast on low', () => {
  const steps = (focusZ: number, detailM: number) => wantedTiles(16, 24, 520, focusZ, detailM);
  const coarseFrom = (focusZ: number, detailM: number) =>
    Math.min(...steps(focusZ, detailM).flatMap((t) => (t.step === 2 ? [t.distance] : [])));

  it('keeps 1 m tiles only near on the coast, also for the tiles north of the pass', () => {
    const north = steps(1060, 140).filter((t) => t.tz * 64 < 1000 && t.distance > 40);
    expect(north.length).toBeGreaterThan(0);
    expect(north.every((t) => t.step === 2)).toBe(true);
    // The old world and the finer presets keep their steps.
    expect(coarseFrom(500, 140)).toBeGreaterThan(90);
    expect(coarseFrom(1060, 220)).toBeGreaterThan(90);
  });
});

describe('waterfalls', () => {
  it('are drawn only within reach of the camera', () => {
    const scene = {
      ...coastScene(),
      props: [
        { model: 'waterfall' as const, x: 143, z: 14, rot: 0, scale: 1, width: 6, height: 14 },
      ],
    };
    const falls = createWaterfalls(scene, () => 0, fakeAtmosphereUniforms(), []);
    const sheet = falls.group.getObjectByName('waterfalls:sheet')!;
    falls.update(new Vector3(143, 5, 60));
    expect(sheet.visible).toBe(true);
    falls.update(new Vector3(143, 5, 60 + FALL_VIEW_M));
    expect(sheet.visible).toBe(false);
    falls.dispose();
  });
});

describe('grain fields (M6.3 §3.1)', () => {
  const cover = {
    ...fakeEnvironment().ground_cover,
    layers: {
      ...fakeEnvironment().ground_cover.layers,
      field: [
        { asset: 'asset.cover_field' as never, per_m2: 2, scale: [1, 1.2] as [number, number] },
      ],
    },
  };
  const ctx = coverContext(heights.ground, heights.surfaceAt, [], cover);

  it('stands rows of wheat and cabbage on their own furlongs, inside the field', () => {
    const arrays = buildCropArrays(heights.ground, heights.surfaceAt, 0, 0)!;
    const vertices = arrays.positions.length / 3;
    expect(vertices % 3).toBe(0);
    expect(vertices / 3).toBeGreaterThan(400);
    expect(vertices / 3).toBeLessThan(6000);
    for (let v = 0; v < vertices; v++) {
      const [x, y, z] = [0, 1, 2].map((k) => arrays.positions[v * 3 + k]!);
      expect(coastGround(x!, z!)).toBe('field');
      expect(y! - heights.surfaceAt(x!, z!)).toBeGreaterThan(-0.2);
      expect(arrays.sway[v]).toBeLessThan(2.8);
    }
    expect(buildCropArrays(heights.ground, heights.surfaceAt, 128, 0)).toBeNull();
  });

  it('draws the rows only with models on, one block per frame', () => {
    const rows = createCropRows(heights.ground, heights.surfaceAt, fakeAtmosphereUniforms());
    const camera = new Vector3(40, 20, 60);
    rows.updateView(camera, camera);
    expect(rows.group.children).toHaveLength(0);
    rows.setQuality(QUALITY_PROFILES.high);
    rows.updateView(camera, camera);
    expect(rows.group.children).toHaveLength(1);
    expect(rows.pendingWork()).toBe(0);
    rows.updateView(new Vector3(40, 20, 900), camera);
    expect(rows.group.children[0]!.visible).toBe(false);
    rows.setQuality(QUALITY_PROFILES.low);
    expect(rows.group.visible).toBe(false);
    rows.dispose();
  });

  it('stands tufts only on the wheat of field ground', () => {
    let tufts = 0;
    const cells = Math.ceil(88 / cover.cell_m);
    for (let cz = 0; cz < cells; cz++) {
      for (let cx = 0; cx < cells; cx++) {
        const values = coverCell(ctx, cx, cz).get(CROP_COVER) ?? new Float32Array();
        for (let i = 0; i < values.length; i += COVER_STRIDE) {
          const x = values[i]!;
          const z = values[i + 2]!;
          tufts++;
          expect(coastGround(x, z)).toBe('field');
          expect(cropStands(x, z)).toBe(true);
          expect(cropAt(x, z).kind).toBe('wheat');
        }
      }
    }
    // Wheat covers about 40 × 17 m of it, 2 per m².
    expect(tufts).toBeGreaterThan(700);
    expect(tufts).toBeLessThan(1700);
    // The asset named in the YAML is never fetched for it.
    expect(coverAssets(cover)).not.toContain('asset.cover_field');
  });

  it('never moves the plants of the other ground types, wherever the layer is listed', () => {
    const { field: _grain, ...plain } = cover.layers;
    const before = coverContext(heights.ground, heights.surfaceAt, [], { ...cover, layers: plain });
    const after = coverContext(heights.ground, heights.surfaceAt, [], {
      ...cover,
      layers: { field: cover.layers.field ?? [], ...plain },
    });
    const meadow = (ctx: typeof before) =>
      [...coverCell(ctx, 14, 4)].filter(([asset]) => asset !== CROP_COVER);
    expect(meadow(before).length).toBeGreaterThan(0);
    expect(meadow(after)).toEqual(meadow(before));
  });

  it('thins grain less than the meadow', () => {
    const at = (density: number) =>
      coverInstances(ctx, 40, 70, 24, density).get(CROP_COVER)?.length ?? 0;
    expect(at(0.5) / at(1)).toBeGreaterThan(0.65);
    expect(at(0)).toBe(0);
  });

  it('draws the tufts as one instanced mesh', async () => {
    const layer = createGroundCover(ctx, fakeRegistry(fakeCoverModels()));
    layer.setQuality({ groundCoverDensity: 1, groundCoverDistanceM: 24, waterAnimated: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
    layer.update(new Vector3(40, 0, 70));
    const crops = layer.group.children.filter(
      (child) => child instanceof InstancedMesh && child.name.includes('crop'),
    );
    expect(crops).toHaveLength(1);
    expect((crops[0] as InstancedMesh).count).toBeGreaterThan(250);
    layer.dispose();
  });

  it('builds a light tuft standing on the ground', () => {
    const tuft = cropGeometry();
    expect(tuft.getAttribute('position').count / 3).toBeLessThanOrEqual(32);
    tuft.computeBoundingBox();
    expect(tuft.boundingBox!.min.y).toBe(0);
    expect(tuft.boundingBox!.max.y).toBeGreaterThan(0.8);
    expect(tuft.boundingBox!.max.y).toBeLessThan(1.2);
    tuft.dispose();
  });
});
