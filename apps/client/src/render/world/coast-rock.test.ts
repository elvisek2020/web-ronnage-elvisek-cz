import {
  MeshLambertMaterial,
  ShaderLib,
  Vector3,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { describe, expect, it } from 'vitest';
import { coastRock } from './coast-rock';
import { createNearCircles } from './plant-forms';
import { createSeeThrough } from './see-through';

describe('boulders of the coast (M6.3)', () => {
  it('patch a clone and leave the one of the old regions alone', () => {
    const source = new MeshLambertMaterial({ name: 'Rocks' });
    const circles = createNearCircles();
    const rock = coastRock(source, createSeeThrough(), {
      circles,
      at: new Vector3(),
      still: true,
      stem: -1,
      greens: false,
    });
    expect(rock).not.toBe(source);
    const shader = {
      uniforms: {},
      vertexShader: ShaderLib.lambert.vertexShader,
      fragmentShader: ShaderLib.lambert.fragmentShader,
    } as unknown as WebGLProgramParametersWithUniforms;
    rock.onBeforeCompile(shader, null as never);
    expect(shader.vertexShader).toContain('vRockAt = vec3');
    // It takes the place of its far form point by point.
    expect(shader.uniforms.wNearReach).toBe(circles.reach);
    expect(shader.fragmentShader).toContain('vPlantNear < 1.0');
    // Only south of the old zone, moss only on what looks up.
    expect(shader.fragmentShader).toContain('float rockSouth = smoothstep(');
    expect(shader.fragmentShader).toContain('rockUp * smoothstep(');
  });
});
