import { MeshLambertMaterial, ShaderChunk, ShaderLib } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { patchOutfitTint } from '../outfit-tint';
import { patchShadeFill } from '../shade-fill';
import { armourShader, patchArmour } from './armour-material';

const LAMBERT = ShaderLib.lambert.fragmentShader;

describe('armourShader', () => {
  it('reads the surface from the texture and leaves the opacity to the figure', () => {
    const shader = armourShader(LAMBERT);
    expect(shader).toContain('float armourSign = (sampledDiffuseColor.a - 0.60) * 2.5;');
    // `diffuseColor.a` is texture times opacity: a figure fading in would glow and stay opaque.
    expect(shader).toContain('diffuseColor.a = opacity;');
    expect(shader.replace('diffuseColor.a = opacity;', '')).not.toMatch(/[^d]diffuseColor\.a/);
    // The names it uses exist in this three.js.
    expect(ShaderChunk.map_fragment).toContain('vec4 sampledDiffuseColor = texture2D( map');
    expect(LAMBERT).toContain('uniform float opacity;');
  });

  it('throws when three.js moved a chunk it hooks', () => {
    for (const chunk of ['map_fragment', 'lights_fragment_end']) {
      expect(() => armourShader(LAMBERT.replace(`#include <${chunk}>`, ''))).toThrow(chunk);
    }
  });

  it('sits on top of the dye and the shade fill, once', () => {
    const material = new MeshLambertMaterial();
    patchOutfitTint(material, true, false);
    patchShadeFill(material);
    patchArmour(material);
    patchArmour(material);
    const shader = {
      vertexShader: ShaderLib.lambert.vertexShader,
      fragmentShader: LAMBERT,
      uniforms: {} as Record<string, unknown>,
    };
    material.onBeforeCompile(shader as never, vi.fn() as never);
    expect(shader.fragmentShader.match(/float armourSign/g)).toHaveLength(1);
    expect(shader.fragmentShader).toContain('uOutfitTint');
    // The gloss is added to the light after the fill of the shaded side.
    const { fragmentShader } = shader;
    expect(fragmentShader.indexOf('armourGloss * aTint')).toBeGreaterThan(0);
    expect(shader.uniforms.uOutfitTint).toBeDefined();
    expect(material.customProgramCacheKey()).toBe('outfit-tint-mask-no-toe|shade-fill|armour');
  });
});
