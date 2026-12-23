import { MeshLambertMaterial, ShaderLib, type WebGLProgramParametersWithUniforms } from 'three';
import { describe, expect, it } from 'vitest';
import { coastRock } from './coast-rock';

describe('boulders of the coast (M6.3)', () => {
  it('patch a clone, once per material, and leave the one of the old regions alone', () => {
    const source = new MeshLambertMaterial({ name: 'Rocks' });
    const rock = coastRock(source);
    expect(rock).not.toBe(source);
    expect(coastRock(source)).toBe(rock);
    const shader = {
      uniforms: {},
      vertexShader: ShaderLib.lambert.vertexShader,
      fragmentShader: ShaderLib.lambert.fragmentShader,
    } as unknown as WebGLProgramParametersWithUniforms;
    rock.onBeforeCompile(shader, null as never);
    expect(shader.vertexShader).toContain('vRockAt = vec3');
    // Only south of the old zone, moss only on what looks up.
    expect(shader.fragmentShader).toContain('float rockSouth = smoothstep(');
    expect(shader.fragmentShader).toContain('rockUp * smoothstep(');
  });
});
