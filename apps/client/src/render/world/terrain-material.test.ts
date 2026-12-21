import { GROUND_TYPES } from '@ronnage/content-schema';
import { BufferGeometry, Color, Texture } from 'three';
import { describe, expect, it } from 'vitest';
import { crossingScene, tinyScene } from '../scene-fixture';
import {
  GROUND_COLORS,
  decodeGround,
  terrainGeometry,
  terrainHeights,
  terrainShades,
} from '../terrain';
import { fakeEnvironment } from './fake-environment';
import {
  MAX_TERRAIN_SAMPLES,
  SHADE_ATTRIBUTE,
  SPLAT_ATTRIBUTES,
  SPLAT_LAYERS,
  addSplatAttributes,
  createTerrainDetailMaterial,
  createTerrainMaterial,
  planTerrainDetail,
  terrainDetailFragmentCode,
  terrainDetailSampleCount,
  textureMeanLuminance,
  luminance,
  planTerrainShader,
  splatArrays,
  terrainFragmentCode,
  vertexSplatWeights,
} from './terrain-material';

const field = decodeGround(tinyScene());
const index = (type: (typeof GROUND_TYPES)[number]) => GROUND_TYPES.indexOf(type);

describe('vertexSplatWeights', () => {
  it('weights every ground type by its share of the cells around the vertex', () => {
    // Vertex (2, 1): cells grass, water (row 0) and grass, water (row 1).
    const weights = vertexSplatWeights(field, 2, 1);
    expect(weights).toHaveLength(SPLAT_LAYERS);
    expect(weights[index('grass')]).toBeCloseTo(0.5);
    expect(weights[index('water')]).toBeCloseTo(0.5);
    // Corner vertex: one cell only.
    expect(Array.from(vertexSplatWeights(field, 0, 0))).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
    // Vertex (4, 2) on the east edge: bridge (row 1) and dirt (row 2).
    const edge = vertexSplatWeights(field, 4, 2);
    expect(edge[index('bridge')]).toBeCloseTo(0.5);
    expect(edge[index('dirt')]).toBeCloseTo(0.5);
  });

  it('always sums to 1 and is deterministic, also with a ford', () => {
    for (const scene of [tinyScene(), crossingScene()]) {
      const grid = decodeGround(scene);
      for (let iz = 0; iz <= grid.rows; iz++) {
        for (let ix = 0; ix <= grid.cols; ix++) {
          const weights = vertexSplatWeights(grid, ix, iz);
          expect(weights.reduce((sum, w) => sum + w, 0)).toBeCloseTo(1);
          expect(Array.from(vertexSplatWeights(grid, ix, iz))).toEqual(Array.from(weights));
        }
      }
    }
    const crossing = decodeGround(crossingScene());
    expect(vertexSplatWeights(crossing, 2, 2)[index('ford')]).toBeCloseTo(1);
  });

  it('falls back to grass outside the grid', () => {
    expect(vertexSplatWeights(field, 40, 40)[0]).toBe(1);
  });
});

describe('splat attributes', () => {
  it('packs types 0-3 into A and 4-7 into B per vertex', () => {
    const { a, b } = splatArrays(field);
    const count = (field.cols + 1) * (field.rows + 1);
    expect(a).toHaveLength(count * 4);
    expect(b).toHaveLength(count * 4);
    // Vertex (2, 1) has index 1 * 5 + 2 = 7: grass (A.x) and water (B.x) half each.
    expect(a[7 * 4]).toBeCloseTo(0.5);
    expect(b[7 * 4]).toBeCloseTo(0.5);
  });

  it('adds the attributes to the terrain geometry once', () => {
    const geometry = terrainGeometry(field, terrainHeights(field));
    addSplatAttributes(geometry, field, terrainShades(field));
    const first = geometry.getAttribute(SPLAT_ATTRIBUTES[0]);
    expect(first.itemSize).toBe(4);
    expect(first.count).toBe(geometry.getAttribute('position').count);
    expect(geometry.getAttribute(SHADE_ATTRIBUTE).itemSize).toBe(1);
    addSplatAttributes(geometry, field, terrainShades(field));
    expect(geometry.getAttribute(SPLAT_ATTRIBUTES[0])).toBe(first);
  });
});

describe('terrain shader plan', () => {
  const grass = new Texture();
  const dirt = new Texture();

  it('deduplicates shared textures and draws missing layers flat', () => {
    const plan = planTerrainShader({ grass, dirt, bridge: dirt, forest: null }, GROUND_COLORS);
    expect(plan.textures).toEqual([grass, dirt]);
    expect(plan.layers[index('grass')]?.texture).toBe(0);
    expect(plan.layers[index('dirt')]?.texture).toBe(1);
    expect(plan.layers[index('bridge')]?.texture).toBe(1);
    expect(plan.layers[index('forest')]?.texture).toBe(-1);
    const forest = new Color(GROUND_COLORS.forest);
    expect(plan.layers[index('forest')]?.color).toEqual([forest.r, forest.g, forest.b]);
    expect(plan.layers[index('forest')]?.targetLuminance).toBeCloseTo(luminance(forest));
  });

  it('generates one sampler per texture and one term per layer', () => {
    const plan = planTerrainShader({ grass, dirt, bridge: dirt }, GROUND_COLORS);
    const code = terrainFragmentCode(plan);
    expect(code.match(/texture2D\(uTerrainTex\d/g)).toHaveLength(2);
    expect(code.match(/terrainAlbedo \+=/g)).toHaveLength(SPLAT_LAYERS);
    expect(code).toContain('vSplatB.z');
    expect(code).toContain('vTerrainShade');
  });

  it('injects attributes, uniforms and the blend into the Lambert shader', () => {
    const plan = planTerrainShader({ grass, dirt }, GROUND_COLORS);
    const material = createTerrainMaterial(plan, 6);
    const shader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: '#include <common>\nvoid main() {\n#include <begin_vertex>\n}',
      fragmentShader: '#include <common>\nvoid main() {\n#include <map_fragment>\n}',
    };
    material.onBeforeCompile(shader as never, undefined as never);
    expect(shader.uniforms.uTerrainTile?.value).toBe(6);
    expect(shader.uniforms.uTerrainTex0?.value).toBe(grass);
    expect(shader.uniforms.uTerrainTex1?.value).toBe(dirt);
    expect(shader.vertexShader).toContain('attribute vec4 splatA;');
    expect(shader.vertexShader).toContain('vTerrainUv = position.xz / uTerrainTile;');
    expect(shader.fragmentShader).toContain('uniform sampler2D uTerrainTex1;');
    expect(shader.fragmentShader).not.toContain('#include <map_fragment>');
    expect(material.customProgramCacheKey()).toContain('terrain-splat');
    expect(material.flatShading).toBe(true);
    material.dispose();
    new BufferGeometry().dispose();
  });
});

describe('terrain detail (M4.3.1)', () => {
  const detail = fakeEnvironment().terrain_detail;
  const textures = Object.fromEntries(GROUND_TYPES.map((type) => [type, new Texture()]));

  it('uses the per-layer tile size, else the world tile, and the measured texture means', () => {
    const shader = planTerrainShader(textures, GROUND_COLORS);
    const plan = planTerrainDetail(shader, detail, 6, () => 0.3);
    expect(plan.layerTiles[index('cobble')]).toBe(3);
    expect(plan.layerTiles[index('dirt')]).toBe(5);
    expect(plan.layerTiles[index('grass')]).toBe(6);
    expect(plan.means).toEqual(shader.textures.map(() => 0.3));
    // Images that cannot be read (node) fall back to a typical albedo.
    const fallback = planTerrainDetail(shader, detail, 6);
    expect(fallback.means.every((mean) => mean > 0)).toBe(true);
    expect(textureMeanLuminance(new Texture())).toBeNull();
  });

  it('takes at most 16 texture samples: tile + macro per textured layer, none for the mean', () => {
    const plan = planTerrainDetail(
      planTerrainShader(textures, GROUND_COLORS),
      detail,
      6,
      () => 0.3,
    );
    const code = terrainDetailFragmentCode(plan);
    const samples = code.match(/textureGrad\(uTerrainTex\d/g) ?? [];
    expect(samples).toHaveLength(terrainDetailSampleCount(plan));
    expect(samples.length).toBeLessThanOrEqual(MAX_TERRAIN_SAMPLES);
    expect(code).not.toContain('textureLod');
    // Every layer is skipped when its weight is 0 (no samples taken).
    expect(code.match(/if \(vSplat[AB]\.[xyzw] > /g)).toHaveLength(SPLAT_LAYERS);
    // Macro anti-repetition (rotated), noisy sharpened borders, palette mix from the YAML.
    expect(code).toContain('terrainMacroUv = mat2(');
    expect(code).toContain(`pow(max(height, 0.0001), ${detail.blend_sharpness}.0)`);
    expect(code).toContain(`, ${detail.palette_mix});`);
    expect(code).toContain('terrainAcc / max(terrainWsum');
  });

  it('draws flat layers without samples', () => {
    const plan = planTerrainDetail(
      planTerrainShader({ grass: textures.grass }, GROUND_COLORS),
      detail,
      6,
    );
    expect(terrainDetailSampleCount(plan)).toBe(2);
    expect(terrainDetailFragmentCode(plan).match(/textureGrad\(/g)).toHaveLength(2);
  });

  it('builds a smooth-shaded material with crisp texture filtering', () => {
    const grass = new Texture();
    const plan = planTerrainDetail(
      planTerrainShader({ grass }, GROUND_COLORS),
      detail,
      6,
      () => 0.3,
    );
    const material = createTerrainDetailMaterial(plan, 6, 8);
    expect(material.flatShading).toBe(false);
    expect(material.name).toBe('terrain:detail');
    expect(grass.anisotropy).toBe(8);
    const faceted = createTerrainDetailMaterial(
      planTerrainDetail(plan.shader, { ...detail, smooth_normals: false }, 6, () => 0.3),
      6,
    );
    expect(faceted.flatShading).toBe(true);
    const shader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: '#include <common>\nvoid main() {\n#include <begin_vertex>\n}',
      fragmentShader: '#include <common>\nvoid main() {\n#include <map_fragment>\n}',
    };
    material.onBeforeCompile(shader as never, undefined as never);
    expect(shader.vertexShader).toContain('vTerrainWorld = position.xz;');
    expect(shader.fragmentShader).toContain('float terrainNoise(vec2 p)');
    expect(shader.fragmentShader).toContain('uniform sampler2D uTerrainTex0;');
    expect(material.customProgramCacheKey()).toContain('terrain-detail');
    material.dispose();
    faceted.dispose();
  });
});
