import { MeshLambertMaterial, ShaderLib, type WebGLProgramParametersWithUniforms } from 'three';
import { describe, expect, it } from 'vitest';
import {
  OUTFIT_TOE,
  OUTFIT_TINT_ATTRIBUTE,
  outfitTintOf,
  outfitTintShader,
  outfitTintStrength,
  patchOutfitTint,
  setOutfitTint,
} from './outfit-tint';

const lambert = {
  vertexShader: ShaderLib.lambert.vertexShader,
  fragmentShader: ShaderLib.lambert.fragmentShader,
};

describe('outfitTintStrength', () => {
  it('turns the tint off for natural (#ffffff) and clamps the rule', () => {
    expect(outfitTintStrength('#ffffff', 0.85)).toBe(0);
    expect(outfitTintStrength('#FFFFFF', 0.85)).toBe(0);
    expect(outfitTintStrength('#4f8ad0', 0.85)).toBe(0.85);
    expect(outfitTintStrength('#4f8ad0', 3)).toBe(1);
    expect(outfitTintStrength('#4f8ad0', -1)).toBe(0);
    expect(outfitTintStrength('#4f8ad0', Number.NaN)).toBe(0);
  });
});

describe('outfitTintShader', () => {
  it('reads the cloth mask attribute when the mesh has one', () => {
    const { vertexShader, fragmentShader } = outfitTintShader(lambert, true);
    expect(vertexShader).toContain(`attribute float ${OUTFIT_TINT_ATTRIBUTE};`);
    expect(vertexShader).toContain(`vOutfitTintMask = ${OUTFIT_TINT_ATTRIBUTE};`);
    expect(fragmentShader).toContain('varying float vOutfitTintMask;');
    expect(fragmentShader).toContain('uniform vec3 uOutfitTint;');
    expect(fragmentShader).toContain('uniform float uOutfitTintStrength;');
    // The re-colouring runs after the texture sample, keeping it (mix, not replace).
    const map = fragmentShader.indexOf('#include <map_fragment>');
    const mix = fragmentShader.indexOf('mix(diffuseColor.rgb, outfitCloth, outfitMix)');
    expect(map).toBeGreaterThan(0);
    expect(mix).toBeGreaterThan(map);
  });

  it('treats the whole outfit as cloth without the attribute', () => {
    const { vertexShader, fragmentShader } = outfitTintShader(lambert, false);
    expect(vertexShader).toBe(lambert.vertexShader);
    expect(fragmentShader).toContain('#define vOutfitTintMask 1.0');
    expect(fragmentShader).not.toContain('varying float vOutfitTintMask');
  });

  it('fails loudly when three.js changed the hooked chunks', () => {
    expect(() =>
      outfitTintShader({ vertexShader: 'void main() {}', fragmentShader: '' }, false),
    ).toThrow(/chunk/);
  });
});

describe('patchOutfitTint', () => {
  it('patches once per variant with per-material uniforms and program keys', () => {
    const a = new MeshLambertMaterial();
    const b = new MeshLambertMaterial();
    const uniformsA = patchOutfitTint(a, true);
    const uniformsB = patchOutfitTint(b, false);
    expect(patchOutfitTint(a, true)).toBe(uniformsA);
    expect(outfitTintOf(a)).toBe(uniformsA);
    expect(outfitTintOf(new MeshLambertMaterial())).toBeNull();
    expect(a.customProgramCacheKey()).not.toBe(b.customProgramCacheKey());

    const shader = {
      ...lambert,
      uniforms: {},
    } as unknown as WebGLProgramParametersWithUniforms;
    a.onBeforeCompile(shader, undefined as never);
    expect(shader.vertexShader).toContain(OUTFIT_TINT_ATTRIBUTE);
    expect(shader.uniforms.uOutfitTint).toBe(uniformsA.uOutfitTint);
    expect(shader.uniforms.uOutfitTintStrength).toBe(uniformsA.uOutfitTintStrength);

    setOutfitTint(uniformsA, '#a63a4c', 0.85);
    expect(uniformsA.uOutfitTint.value.getHexString()).toBe('a63a4c');
    expect(uniformsA.uOutfitTintStrength.value).toBe(0.85);
    expect(uniformsB.uOutfitTintStrength.value).toBe(0);
    setOutfitTint(uniformsA, '#ffffff', 0.85);
    expect(uniformsA.uOutfitTintStrength.value).toBe(0);
  });
});

describe('lift of near-black cloth (M4.14)', () => {
  it('runs after the tint, so it works for the natural colour too', () => {
    const { fragmentShader } = outfitTintShader(
      {
        vertexShader: '#include <common>\n#include <begin_vertex>',
        fragmentShader: '#include <common>\n#include <map_fragment>',
      },
      false,
    );
    expect(fragmentShader.indexOf('outfitToe')).toBeGreaterThan(
      fragmentShader.indexOf('outfitCloth, outfitMix'),
    );
    // Only the darkest tones: cloth of a normal brightness keeps its texture.
    expect(OUTFIT_TOE.end).toBeLessThan(0.1);
  });

  it('M6.5: can be left out, so painted armour beside dyed cloth stays as it is', () => {
    const { fragmentShader } = outfitTintShader(lambert, true, false);
    expect(fragmentShader).toContain('outfitCloth, outfitMix');
    expect(fragmentShader).not.toContain('outfitToe');
    const material = new MeshLambertMaterial();
    const lifted = patchOutfitTint(material, true);
    const key = material.customProgramCacheKey();
    expect(patchOutfitTint(material, true, false)).not.toBe(lifted);
    expect(material.customProgramCacheKey()).not.toBe(key);
  });
});
