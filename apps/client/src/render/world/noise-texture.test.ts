/** The noise of the ground from a texture is the noise the shader worked out. */
import { describe, expect, it } from 'vitest';
import { shaderNoise } from './coast-ground';
import { NOISE_CELLS, NOISE_CELLS_BELOW, noiseCells, noiseHash } from './noise-texture';
import { SEA_GRAD_GLSL } from './sea-shader';
import { GROUND_NOISE_GLSL, SLOW_NOISE_GLSL, WORLD_NOISE_GLSL } from './shader-chunks';

describe('noise texture', () => {
  const cells = noiseCells();
  const texel = (x: number, z: number) => {
    const wrap = (i: number) => ((i % NOISE_CELLS) + NOISE_CELLS) % NOISE_CELLS;
    return (cells[wrap(z) * NOISE_CELLS + wrap(x)] as number) / 255;
  };

  it('holds the hash of the shader, also outside of the map', () => {
    // `shaderNoise` counts in double precision: near zero both agree, farther out only the texture follows the card.
    let far = 0;
    let n = 0;
    for (let z = -NOISE_CELLS_BELOW; z < 128; z += 3) {
      for (let x = -NOISE_CELLS_BELOW; x < 128; x += 5) {
        n++;
        // At a corner of a cell the noise is the hash of that cell.
        if (Math.abs(texel(x, z) - shaderNoise(x, z)) > 0.05) far++;
      }
    }
    // Only where `fract` jumps from 1 to 0 does the last bit decide.
    expect(far / n).toBeLessThan(0.01);
  });

  it('rounds like the card: the meadow east of Kotvín keeps its colour', () => {
    expect(noiseHash(5, 15)).toBeLessThan(0.01);
  });

  it('covers the coast for every cell of two metres and more', () => {
    expect(1536 / 2).toBeLessThan(NOISE_CELLS - NOISE_CELLS_BELOW);
  });

  it('changes nothing but the way to the noise', () => {
    const without = (glsl: string) =>
      glsl
        .replace('uniform sampler2D wNoiseMap;\n', '')
        .replace(/vec4 wHash4\([\s\S]*?\n}\n/, '')
        .replace(/float wNoise\([\s\S]*?\n}/, '');
    expect(GROUND_NOISE_GLSL).toContain('textureLod(wNoiseMap');
    expect(WORLD_NOISE_GLSL).not.toContain('wNoiseMap');
    expect(without(GROUND_NOISE_GLSL)).toBe(without(WORLD_NOISE_GLSL));
    // The water has both, so their names must differ.
    expect(GROUND_NOISE_GLSL).toContain(SLOW_NOISE_GLSL.replace('wNoiseSlow', 'wNoise'));
  });

  it('is not asked for the phase of the breakers, whose hard front would be a staircase', () => {
    const phase = /float seaAlong = [^;]*;/.exec(SEA_GRAD_GLSL)?.[0];
    expect(phase).toContain('wNoise(');
    expect(phase).not.toContain('wNoiseSlow');
  });
});
