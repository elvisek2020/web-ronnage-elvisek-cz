import { MeshLambertMaterial, type Mesh } from 'three';
import { expect, it, vi } from 'vitest';
import { QUALITY_PROFILES } from '../../settings/quality';
import { hillsScene } from '../scene-fixture';
import { allWorldModels, fakeRegistry, fakeWorldVisuals } from './fake-assets';
import { fakeAtmosphereUniforms } from './fake-uniforms';
import { createScatterLayer, type ScatterLayer } from './scatter-layer';
import { createTerrainHeights } from './terrain-heights';

// Far trees are pictures baked on the graphics card; here only their number counts.
vi.mock('../renderer', async (original) => ({
  ...(await original<object>()),
  activeRenderer: () => ({}),
}));
vi.mock('./tree-impostors', async (original) => ({
  ...(await original<object>()),
  createImpostorAtlas: () => {
    const baked = new Map<string, object[]>();
    return {
      material: new MeshLambertMaterial(),
      bake: (kind: string) => void baked.set(kind, [{ row: 0, halfWidth: 1, height: 1, minY: 0 }]),
      variantsOf: (kind: string) => baked.get(kind) ?? null,
      dispose: () => undefined,
    };
  },
}));

async function settle(layer: ScatterLayer): Promise<void> {
  for (let i = 0; i < 80; i++) {
    layer.update(-60, 64);
    if (i % 10 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  expect(layer.pending()).toBe(0);
}

function farTrees(layer: ScatterLayer): number {
  let count = 0;
  layer.group.traverse((node) => {
    if (node.name === 'scatter:impostors')
      count += (node as Mesh).geometry.getAttribute('impYaw').count / 4;
  });
  return count;
}

it('another preset gets the woods of that preset, also where the character stands still', async () => {
  const trees: Record<string, number> = {};
  const { medium, high } = QUALITY_PROFILES;
  for (const [name, presets] of Object.entries({
    medium: [medium],
    high: [high],
    'medium, then high': [medium, high],
    'high, then medium': [high, medium],
  })) {
    const layer = createScatterLayer(createTerrainHeights(hillsScene()), {
      uniforms: fakeAtmosphereUniforms(),
      registry: fakeRegistry(allWorldModels()),
      visuals: fakeWorldVisuals(),
    });
    for (const preset of presets) {
      layer.setQuality(preset);
      await settle(layer);
    }
    trees[name] = farTrees(layer);
    layer.dispose();
  }
  expect(trees.medium).toBeGreaterThan(0);
  expect(trees.high).toBeGreaterThan(trees.medium!);
  expect(trees['medium, then high']).toBe(trees.high);
  expect(trees['high, then medium']).toBe(trees.medium);
});
