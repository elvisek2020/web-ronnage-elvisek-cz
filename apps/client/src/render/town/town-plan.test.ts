import type { MapProp, PropModel } from '@ronnage/content-schema';
import { PROP_MODELS } from '@ronnage/content-schema';
import { BoxGeometry, MeshLambertMaterial, type WebGLProgramParametersWithUniforms } from 'three';
import { describe, expect, it } from 'vitest';
import { fakeAtmosphereUniforms } from '../world/fake-uniforms';
import { addTownMotion, registerTownAnimation } from './town-animation';
import {
  isTownKitProp,
  isTownProp,
  isTownSmallProp,
  TOWN_KIT_MODELS,
  TOWN_MODELS,
  TOWN_SMALL_MODELS,
  townHash,
} from './town-models';
import { planTownSectors } from './town-plan';
import { townDetailOf } from './types';

const prop = (model: PropModel, x: number, z: number): MapProp => ({
  model,
  x,
  z,
  rot: 0,
  scale: 1,
});

describe('M6.3 town contract (step C0)', () => {
  it('assigns every M6.3 prop model to exactly one part', () => {
    // What came later is drawn elsewhere (`fame_totem`: `fame-totems.ts`).
    const added = PROP_MODELS.slice(
      PROP_MODELS.indexOf('town_house'),
      PROP_MODELS.indexOf('rubble') + 1,
    );
    expect([...TOWN_MODELS].sort()).toEqual([...added].sort());
    for (const model of added) {
      expect(TOWN_KIT_MODELS.has(model), model).toBe(!TOWN_SMALL_MODELS.has(model));
    }
    // The stone bridge is a town prop, the old wooden ones are not.
    expect(isTownProp({ model: 'bridge', style: 'stone_base' })).toBe(true);
    expect(isTownProp({ model: 'bridge' })).toBe(false);
    for (const [model, style] of [
      ['dock', 'timber'],
      ['waystone', 'stone_base'],
    ] as const) {
      expect(isTownKitProp({ model, style })).toBe(true);
      expect(isTownProp({ model })).toBe(false);
    }
    // A garden wall is masonry, a hedge is a small prop; never both.
    expect(isTownKitProp({ model: 'hedge', style: 'stone_base' })).toBe(true);
    expect(isTownSmallProp({ model: 'hedge', style: 'stone_base' })).toBe(false);
    expect(isTownSmallProp({ model: 'hedge' })).toBe(true);
  });

  it('groups town props into 48 m sectors in a stable order and ignores the rest', () => {
    const sectors = planTownSectors([
      prop('boat', 100, 100),
      prop('town_house', 10, 100),
      prop('house', 10, 100),
      prop('town_wall', 10, 10),
      prop('lamp_post', 11, 101),
    ]);
    expect(sectors.map((s) => [s.sx, s.sz, s.kit.length, s.small.length])).toEqual([
      [0, 0, 1, 0],
      [0, 2, 1, 1],
      [2, 2, 0, 1],
    ]);
    expect(sectors[0]).toMatchObject({ x: 24, z: 24 });
    expect(planTownSectors([])).toEqual([]);
  });

  it('hashes the position, not the index', () => {
    expect(townHash(prop('town_house', 466.25, 1248.75), 1)).toBe(
      townHash(prop('inn', 466.25, 1248.75), 1),
    );
    expect(townHash({ x: 1, z: 2 }, 1)).not.toBe(townHash({ x: 1, z: 2.01 }, 1));
  });

  it('follows the existing quality fields', () => {
    expect(townDetailOf({ terrain: 'flat', propModels: false, postProcessing: 'none' })).toBe(
      'low',
    );
    expect(townDetailOf({ terrain: 'textured', propModels: true, postProcessing: 'fxaa' })).toBe(
      'medium',
    );
    expect(townDetailOf({ terrain: 'textured', propModels: true, postProcessing: 'full' })).toBe(
      'high',
    );
  });

  it('patches a material once and keeps its own hook', () => {
    const material = new MeshLambertMaterial();
    let own = 0;
    material.onBeforeCompile = () => {
      own++;
    };
    const uniforms = fakeAtmosphereUniforms();
    registerTownAnimation(registerTownAnimation(material, uniforms), uniforms);
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: '#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>',
      fragmentShader: '',
    };
    material.onBeforeCompile(
      shader as unknown as WebGLProgramParametersWithUniforms,
      null as never,
    );
    expect(own).toBe(1);
    expect(shader.uniforms.townTime).toBe(uniforms.uTime);
    expect(shader.vertexShader.match(/vec3 townRotate/g)).toHaveLength(1);
    expect(material.customProgramCacheKey()).toContain('town-animation');
  });

  it('writes the motion of every vertex', () => {
    const geometry = new BoxGeometry(1, 2, 1);
    addTownMotion(geometry, { kind: 'wave', amount: (_x, y) => Math.max(0, -y), axis: [0, 0, 1] });
    const motion = geometry.getAttribute('townMotion');
    expect(motion.count).toBe(geometry.getAttribute('position').count);
    expect(motion.getX(0)).toBe(2);
    expect(motion.getZ(0)).toBe(Math.max(0, -geometry.getAttribute('position').getY(0)));
    expect(geometry.getAttribute('townAxis').getZ(3)).toBe(1);
  });
});
