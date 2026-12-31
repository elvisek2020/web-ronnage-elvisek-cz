import { ShaderChunk, ShaderLib, UniformsLib, UniformsUtils } from 'three';
import { describe, expect, it } from 'vitest';
import {
  CLOUD_SHADOW_GLSL,
  cloudShadowPerVertex,
  heightFogAmount,
  heightFogInstalled,
  heightFogUniforms,
  installHeightFog,
  scatterLobe,
} from './height-fog';

describe('height fog chunk patch (M6.2 §11.4)', () => {
  it('patches the fog and light chunks once', () => {
    installHeightFog();
    installHeightFog();
    expect(heightFogInstalled()).toBe(true);
    expect(ShaderChunk.fog_fragment).toContain('ronnageHeightFog');
    expect(ShaderChunk.fog_vertex).toContain('vFogWorldPosition');
    const lights = ShaderChunk.lights_fragment_begin;
    expect(lights.match(/ronnageCloudShadow/g)?.length).toBe(1);
    // Linear fog stays three's smoothstep.
    expect(ShaderChunk.fog_fragment).toContain('smoothstep( fogNear, fogFar, vFogDepth )');
  });

  it('shares the typed-array uniforms by reference through cloned materials', () => {
    const shared = heightFogUniforms();
    const lambert = UniformsUtils.clone(ShaderLib.lambert.uniforms);
    expect(lambert.ronnageFogParams?.value).toBe(shared.params);
    const merged = UniformsUtils.merge([UniformsLib.fog]);
    expect(merged.ronnageFogSun?.value).toBe(shared.sun);
    shared.params[0] = 0.5;
    expect((lambert.ronnageFogParams?.value as Float32Array)[0]).toBe(0.5);
    shared.params[0] = 0;
  });

  it('guards the shared cloud GLSL against double inclusion', () => {
    expect(CLOUD_SHADOW_GLSL).toContain('#ifndef RONNAGE_CLOUD_GLSL');
  });

  it('lets the vertices of the land work out the shadow of the clouds', () => {
    installHeightFog();
    const shader = {
      vertexShader: '#include <common>\nvoid main() {\n#include <fog_vertex>\n}',
      fragmentShader: '#include <common>\nvoid main() {\n#include <lights_fragment_begin>\n}',
    };
    cloudShadowPerVertex(shader, 'position');
    expect(shader.vertexShader).toContain('vCloudShadow = ronnageCloudShadowAt( position );');
    expect(shader.fragmentShader).toContain('directLight.color *= vCloudShadow;');
    expect(shader.fragmentShader).not.toContain('ronnageCloudShadowAt');
    // Everything else of the lights is the text of the chunk.
    expect(shader.fragmentShader).toContain('RE_Direct( directLight');
  });

  it('thins with height and keeps a distance haze', () => {
    const base = { density: 0.003, falloffM: 30, baseY: 0, hazeFloor: 0.1, camY: 2 };
    const ground = heightFogAmount({ ...base, dist: 600, dy: 0 });
    const peak = heightFogAmount({ ...base, dist: 600, dy: 200 });
    expect(ground).toBeGreaterThan(0.8);
    expect(peak).toBeLessThan(ground);
    expect(peak).toBeGreaterThan(0.1);
    // Looking down into a valley is foggier than across it.
    expect(heightFogAmount({ ...base, camY: 80, dist: 300, dy: -80 })).toBeGreaterThan(
      heightFogAmount({ ...base, camY: 80, dist: 300, dy: 0 }),
    );
    expect(heightFogAmount({ ...base, dist: 50, dy: 0, startM: 80 })).toBe(0);
    expect(heightFogAmount({ ...base, dist: 1500, dy: 300, fadeEndM: 1500 })).toBe(1);
  });

  it('has a tight warm lobe towards the sun (round 4)', () => {
    expect(scatterLobe(1)).toBeCloseTo(1);
    expect(scatterLobe(-0.5)).toBe(0);
    expect(scatterLobe(0.9)).toBeGreaterThan(0.25);
    expect(scatterLobe(0.5)).toBeLessThan(0.02);
  });
});
