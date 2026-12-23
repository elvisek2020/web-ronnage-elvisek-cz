import { MeshLambertMaterial, ShaderLib, type WebGLProgramParametersWithUniforms } from 'three';
import { describe, expect, it } from 'vitest';
import { patchOutfitTint } from './outfit-tint';
import { NIGHT_FILL, patchShadeFill, SHADE_FILL, shadeFillShader } from './shade-fill';

const source = () => ({
  vertexShader: ShaderLib.lambert.vertexShader,
  fragmentShader: ShaderLib.lambert.fragmentShader,
  uniforms: {},
});

describe('shade fill of the characters (M4.14)', () => {
  it('adds light after the lights, only in a fogged scene (the world, not the lobby)', () => {
    const patched = shadeFillShader(ShaderLib.lambert.fragmentShader);
    const lights = patched.indexOf('#include <lights_fragment_end>');
    const fill = patched.indexOf('defined( USE_FOG ) && NUM_DIR_LIGHTS > 0');
    expect(lights).toBeGreaterThan(0);
    expect(fill).toBeGreaterThan(lights);
    expect(patched).toContain(`${SHADE_FILL.toFixed(2)} * fillFacing * fillDark`);
    expect(() => shadeFillShader('void main() {}')).toThrow(/lights_fragment_end/);
  });

  it('keeps the outfit patch below it, with an own program key, and is applied once', () => {
    const material = new MeshLambertMaterial();
    patchOutfitTint(material, true);
    patchShadeFill(material);
    patchShadeFill(material);
    const shader = source() as unknown as WebGLProgramParametersWithUniforms;
    material.onBeforeCompile(shader, null as never);
    expect(shader.fragmentShader).toContain('uOutfitTint');
    expect(shader.fragmentShader.split('fillFacing =').length).toBe(2);
    expect(material.customProgramCacheKey()).toBe('outfit-tint-mask|shade-fill');
  });

  it('adds warm light at night only for those who ask for it (M6)', () => {
    const { fragmentShader } = ShaderLib.lambert;
    const night = `${NIGHT_FILL.toFixed(2)} * fillFacing`;
    expect(shadeFillShader(fragmentShader)).not.toContain(night);
    expect(shadeFillShader(fragmentShader, NIGHT_FILL)).toContain(night);
    const person = new MeshLambertMaterial();
    patchShadeFill(person, NIGHT_FILL);
    expect(person.customProgramCacheKey()).toContain(`shade-fill-${NIGHT_FILL.toFixed(2)}`);
  });

  it('gives a plain material a key of its own', () => {
    const plain = new MeshLambertMaterial();
    const before = plain.customProgramCacheKey();
    patchShadeFill(plain);
    expect(plain.customProgramCacheKey()).not.toBe(before);
  });
});
