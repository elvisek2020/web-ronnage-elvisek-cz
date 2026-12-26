import {
  Mesh,
  type MeshLambertMaterial,
  ShaderLib,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveLook } from '../appearance-render';
import { loadCharacterAssets } from '../character-figure';
import { breathAt } from './breath';
import { dressCacheOf } from './dress-cache';
import { assembleDressed } from './dressed-character';
import { piecesOfWorn } from './pieces';
import { hasContent, shippedCatalogs, shippedRegistry } from './shipped-fixture';

const breath = { period_s: 4, low: 1, high: 2 };

describe('the light of a whole set (R2.4)', () => {
  it('swells from low to high and back once in a period', () => {
    const at = [0, 1, 2, 3, 4].map((second) => breathAt(breath, second * 1000, false));
    expect(at.map((light) => Math.round(light * 100) / 100)).toEqual([1, 1.5, 2, 1.5, 1]);
  });

  it('stands still in the middle for whoever wants no motion', () => {
    for (const ms of [0, 700, 2000]) expect(breathAt(breath, ms, true)).toBe(1.5);
  });
});

describe.skipIf(!hasContent)('a dressed figure', () => {
  afterEach(() => vi.restoreAllMocks());

  /** Brightness of the lines the material of the figure is drawn with at two moments. */
  async function lightOf(worn: string): Promise<number[]> {
    const { render, items } = shippedCatalogs();
    const registry = shippedRegistry(render);
    const pieces = piecesOfWorn(worn, 'class.warden', render.visuals.wardrobe, items);
    const bare = { weapon: null, offhand: null };
    const look = resolveLook(render, 'class.warden', '#888888', { body: 'sturdy' }, bare, pieces);
    const assets = await loadCharacterAssets(look, registry, render);
    const figure = assembleDressed(look, assets, render, dressCacheOf(registry));
    const shader = {
      uniforms: {} as Record<string, { value: number }>,
      vertexShader: ShaderLib.lambert.vertexShader,
      fragmentShader: ShaderLib.lambert.fragmentShader,
    };
    figure.object.traverse((part) => {
      if (!(part instanceof Mesh)) return;
      const material = (part as Mesh).material as MeshLambertMaterial;
      if (material.name !== 'person') return;
      material.onBeforeCompile(shader as unknown as WebGLProgramParametersWithUniforms, null!);
    });
    const lights = [0, 2500].map((ms) => {
      vi.spyOn(performance, 'now').mockReturnValue(ms);
      figure.steady();
      return shader.uniforms.uGlow!.value;
    });
    figure.dispose();
    return lights;
  }

  it('breathes in the whole set and in nothing less, from the text everybody gets', async () => {
    const whole = 'keeper_helm,keeper_armor,keeper_leggings,keeper_gloves,keeper_boots';
    expect(await lightOf(whole)).toEqual([0.9, 1.7]);
    expect(await lightOf(whole.replace('keeper_gloves', 'beacon_gloves'))).toEqual([1, 1]);
    expect(await lightOf(whole.replace('keeper_gloves', 'no_such_thing'))).toEqual([1, 1]);
    expect(await lightOf(whole.replace('keeper_helm', ''))).toEqual([1, 1]);
  });
});
