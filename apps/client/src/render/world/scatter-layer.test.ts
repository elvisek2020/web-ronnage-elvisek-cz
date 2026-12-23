import { SCATTER_SEED, scatterCell } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { hillsScene } from '../scene-fixture';
import { allWorldModels, fakeRegistry, fakeWorldVisuals } from './fake-assets';
import { fakeAtmosphereUniforms } from './fake-uniforms';
import { createTerrainHeights } from './terrain-heights';
import {
  keepShare,
  sectorBand,
  sectorDistance,
  sectorInstances,
  shellGeometry,
} from './scatter-layer';
import { createScatterLayer } from './scatter-layer';

const quality = {
  propModels: false,
  propViewM: 420,
  treeLodDistanceM: 60,
  vegetationDensity: 1,
  vegetationWind: true,
  fogFar: 700,
};

describe('vegetation scatter (M6.2 §10.6)', () => {
  const heights = createTerrainHeights(hillsScene());

  it('draws exactly what the shared scatter places (map-gen blocks the same trunks)', () => {
    const lookup = { biomeAt: heights.biomeAt, groundAt: heights.groundTypeAt };
    const expected = [0, 1, 2, 3].flatMap((cz) =>
      [0, 1, 2, 3].flatMap((cx) => scatterCell(SCATTER_SEED, cx, cz, lookup)),
    );
    const instances = sectorInstances({ heights, collision: null }, 0, 0);
    let count = 0;
    for (const list of instances.values()) count += list.length / 6;
    expect(count).toBe(expected.length);
    expect(count).toBeGreaterThan(0);
    // The valley half never scatters.
    for (const list of instances.values()) {
      for (let i = 0; i < list.length; i += 6)
        expect(heights.biomeAt(list[i]!, list[i + 2]!)).not.toBe('valley');
    }
  });

  it('fills blocked forest of the thicket biomes when the collision grid is known', () => {
    const cols = 256;
    const blocked = new Uint8Array(cols * cols).fill(1);
    const withGrid = sectorInstances(
      { heights, collision: { cols, rows: cols, cellSize: 0.5, blocked } },
      0,
      0,
    );
    const without = sectorInstances({ heights, collision: null }, 0, 0);
    const total = (map: Map<string, Float32Array>) =>
      [...map.values()].reduce((sum, list) => sum + list.length / 6, 0);
    expect(total(withGrid)).toBeGreaterThan(total(without));
  });

  it('bands and thinning by distance', () => {
    expect(sectorBand(50, quality)).toBe('mid');
    expect(sectorBand(300, quality)).toBe('far');
    expect(sectorBand(600, quality)).toBe('shell');
    expect(sectorBand(900, quality)).toBe('none');
    expect(keepShare(10, quality)).toBe(1);
    expect(keepShare(420, quality)).toBeCloseTo(0.35, 5);
    expect(sectorDistance(0, 0, 64, 64)).toBe(0);
  });

  it('crown shells merge the trees of a sector', () => {
    const instances = sectorInstances({ heights, collision: null }, 0, 0);
    const shell = shellGeometry(instances);
    expect(shell).not.toBeNull();
    expect(shell!.getAttribute('color')).toBeDefined();
    shell!.dispose();
  });

  it('M4.15: draws no stand-in for plants whose models are loading', async () => {
    let arrive: () => void = () => {};
    const gate = new Promise<void>((resolve) => (arrive = resolve));
    const models = allWorldModels();
    const registry = fakeRegistry(models);
    const layer = createScatterLayer(heights, {
      uniforms: fakeUniforms(),
      registry: { ...registry, model: (id) => gate.then(() => registry.model(id)) },
      visuals: fakeWorldVisuals(),
    });
    layer.setQuality({ ...quality, propModels: true });
    for (let i = 0; i < 10; i++) layer.update(64, 64);
    const waiting = layer.stats().meshes;
    expect(layer.loadingKinds()).toBeGreaterThan(0);
    expect(layer.pending()).toBeGreaterThan(0);
    arrive();
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (let i = 0; i < 20; i++) layer.update(64, 64);
    expect(layer.loadingKinds()).toBe(0);
    expect(layer.pending()).toBe(0);
    expect(layer.stats().meshes).toBeGreaterThan(waiting);
    layer.dispose();
  });

  it('builds sectors lazily, one job per frame', () => {
    const layer = createScatterLayer(heights, {
      uniforms: fakeUniforms(),
      registry: null,
      visuals: null,
    });
    layer.setQuality(quality);
    layer.update(64, 64);
    expect(layer.pending()).toBeGreaterThan(0);
    for (let i = 0; i < 10; i++) layer.update(64, 64);
    expect(layer.pending()).toBe(0);
    expect(layer.stats().meshes).toBeGreaterThan(0);
    layer.dispose();
  });
});

function fakeUniforms() {
  return fakeAtmosphereUniforms();
}
