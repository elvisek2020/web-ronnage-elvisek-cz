import {
  MeshLambertMaterial,
  ShaderLib,
  Vector3,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { describe, expect, it } from 'vitest';
import {
  SEE_OTHERS_M,
  SEE_SHADOW,
  SEE_POINTS,
  SEE_THROUGH_LIFT_M,
  SEE_THROUGH_M,
  createSeeThrough,
  dissolveInFront,
  dissolveRock,
  lookThrough,
  rockShare,
  seeThroughShare,
  seeVertex,
  treeShadowMaterial,
  treeShare,
} from './see-through';

/** The default camera: 45°, 22 m from the character. */
const camera = new Vector3(0, 16.6, 15.6);
const target = new Vector3(0, 1, 0);
/** A point on the way from the camera (0) to the character (1), `off` metres beside it. */
const at = (share: number, off = 0) =>
  camera
    .clone()
    .lerp(target, share)
    .add(new Vector3(off, 0, 0));
const foot = (x: number, z: number) => new Vector3(x, 0, z);
/** The declarations the vertex shader gets (`seeTreeShare`, the twin of `treeShare`). */
const seeVertexPars = () => {
  const shader = { uniforms: {}, vertexShader: '#include <common>', fragmentShader: '' };
  dissolveInFront(shader as unknown as WebGLProgramParametersWithUniforms, createSeeThrough());
  return shader.vertexShader;
};

describe('what hides the character (M6.3)', () => {
  it('clears the way from the camera to the character and nothing behind it', () => {
    expect(seeThroughShare(camera, target, at(0.3))).toBe(1);
    expect(seeThroughShare(camera, target, at(0.75))).toBe(1);
    expect(seeThroughShare(camera, target, at(1))).toBe(0); // what stands at the character stays
    expect(seeThroughShare(camera, target, at(1.4))).toBe(0);
  });

  it('is a circle around the character on the screen, wide enough for the mobs beside it', () => {
    expect(seeThroughShare(camera, target, at(0.8, 4.4))).toBe(1);
    expect(seeThroughShare(camera, target, at(0.8, 9))).toBe(0);
    expect(seeThroughShare(camera, target, at(0.2, 2.2))).toBe(0); // narrower towards the camera
  });

  it('takes a tree as a whole: crown in the cone or right in front of the camera', () => {
    expect(treeShare(camera, target, foot(0, 5))).toBe(1);
    expect(treeShare(camera, target, foot(-6, 4))).toBe(1); // it hid the boar beside the character
    expect(treeShare(new Vector3(0, 5, 18), target, foot(9, 12))).toBe(1); // at a low camera
    expect(treeShare(camera, target, foot(0, -6))).toBe(0); // behind the character
    // M4.17: a crown over the head of the character, from a stem beside or just behind it.
    expect(treeShare(camera, target, foot(1.5, -0.5))).toBeGreaterThan(0.9);
    expect(treeShare(camera, target, foot(-2, 0.5))).toBeGreaterThan(0.9);
    expect(treeShare(camera, target, foot(-13, -2))).toBe(0); // next to it, over nobody
    expect(treeShare(camera, target, foot(-26, 2))).toBe(0); // the wood around stays
  });

  it('leaves the trees behind the camera alone: only their shadows are in the picture', () => {
    // A flat camera (17°, 16 m) and the usual one (25°, 22 m), looking north; the sun low in the south.
    for (const eye of [new Vector3(0, 5.7, 15.3), new Vector3(0, 10.3, 20)]) {
      for (const behind of [8, 12]) {
        expect(treeShare(eye, target, foot(0, eye.z + behind)), `${behind} m`).toBe(0);
      }
      // One whose crown reaches past the camera is in the picture and gone.
      expect(treeShare(eye, target, foot(0, eye.z - 1))).toBe(1);
    }
    expect(seeVertexPars()).toContain('before *= smoothstep( - part.y - 2.000, - part.y, t );');
  });

  it('opens a smaller circle around the target and the attackers and closes it again', () => {
    const see = createSeeThrough();
    const feet = new Vector3(0, 0, 0);
    const boar = { id: 7, x: -9, y: 0, z: -5 };
    lookThrough(see, camera, feet, [boar], 0.05);
    expect(see.value[0]?.toArray()).toEqual([0, SEE_THROUGH_LIFT_M, 0, SEE_THROUGH_M]);
    const first = see.value[1]?.w ?? 0;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(SEE_OTHERS_M);
    for (let i = 0; i < 40; i++) lookThrough(see, camera, feet, [{ ...boar, x: -8 }], 0.05);
    expect(see.value[1]?.x).toBe(-8);
    expect(see.value[1]?.w).toBeCloseTo(SEE_OTHERS_M, 2);
    for (let i = 0; i < 40; i++) lookThrough(see, camera, feet, [], 0.05);
    expect(see.value[1]?.w).toBe(0);
    expect(see.ids[1]).toBe(0);
  });

  it('never uses more points than the shader has', () => {
    const see = createSeeThrough();
    const many = Array.from({ length: 9 }, (_, i) => ({ id: i + 1, x: i, y: 0, z: 0 }));
    lookThrough(see, camera, new Vector3(), many, 0.05);
    expect(see.value).toHaveLength(SEE_POINTS);
    expect(see.ids.slice(1)).toEqual([1, 2, 3, 4]);
  });

  it('is off for a camera that looks at the land from afar', () => {
    const see = createSeeThrough();
    expect(see.value[0]?.w).toBe(0);
    lookThrough(see, new Vector3(0, 60, 200), new Vector3(0, 0, 0), [{ id: 3, x: 0, y: 0, z: 0 }]);
    expect(see.value.every((point) => point.w === 0)).toBe(true);
  });

  it('patches both shaders of a Lambert material', () => {
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: '#include <common>\nvoid main() {}',
      fragmentShader: '#include <common>\nvoid main() {\n#include <clipping_planes_fragment>\n}',
    } as unknown as WebGLProgramParametersWithUniforms;
    const see = createSeeThrough();
    dissolveInFront(shader, see);
    expect(shader.uniforms.wSee).toBe(see);
    expect(shader.vertexShader).toContain('varying vec3 vSeeWorld;');
    expect(shader.vertexShader).toContain('float seeTreeShare( vec3 foot, vec3 eye )');
    expect(shader.fragmentShader).toContain(`uniform vec4 wSee[ ${SEE_POINTS} ];`);
    expect(shader.fragmentShader).toContain('discard;');
    expect(seeVertex('origin', 'true', 'false', '0.7')).toContain(
      'seeTreeShare( origin, cameraPosition )',
    );
    // Bushes, reeds and stones (−1 = no tree) are low and never give way.
    expect(shader.fragmentShader).toContain('if ( vSeeTree.x >= 0.0 ) {');
    // A stem goes above the cut and stays below it; only merged trees sink to it.
    expect(shader.fragmentShader).toContain('vSeeTree.y > 1.006 ? vSeeTree.x : 0.0');
    expect(seeVertex('origin', 'true', 'true', '0.7')).not.toContain('mvPosition.y =');
    expect(seeVertex('origin', 'true', 'true', '0.7', true)).toContain('mvPosition.y =');
  });

  it('takes a boulder that covers somebody as a whole, never a hole in its hollow shell', () => {
    const stone = (x: number, z: number, y = 0.8) => new Vector3(x, y, z);
    expect(rockShare(camera, target, stone(0, 2.5), 2.4)).toBe(1); // the figure stands behind it
    expect(rockShare(camera, target, stone(0, -2.8), 2.4)).toBe(0); // … or in front of it
    expect(rockShare(camera, target, stone(5, 2.5), 2.4)).toBe(0); // beside it, over nobody
    // Up to one and a half times the height of a figure nothing gives way.
    expect(rockShare(camera, target, stone(0, 1.5), 1.6)).toBe(0);
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: '#include <common>\nvoid main() {\n#include <project_vertex>\n}',
      fragmentShader: '#include <common>\nvoid main() {\n#include <clipping_planes_fragment>\n}',
    } as unknown as WebGLProgramParametersWithUniforms;
    const see = createSeeThrough();
    dissolveRock(shader, see);
    expect(shader.uniforms.wSee).toBe(see);
    // One share for the whole stone, and its inside never shows.
    expect(shader.vertexShader).toContain('flat varying float vRockGone;');
    expect(shader.fragmentShader).toContain('! gl_FrontFacing');
    expect(shader.fragmentShader).not.toContain('seeRadius');
  });

  it('takes the shadow of a hidden tree away as a whole, seen from the eye of the player and not of the sun', () => {
    const see = createSeeThrough();
    lookThrough(see, camera, new Vector3());
    expect(see.eye.value.toArray()).toEqual(camera.toArray());
    const bark = new MeshLambertMaterial();
    const depth = treeShadowMaterial(bark, see, new Vector3(), new Vector3(0, 0.45, 0), true);
    expect(treeShadowMaterial(bark, see, new Vector3(), new Vector3(), true)).toBe(depth);
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: ShaderLib.depth.vertexShader,
      fragmentShader: ShaderLib.depth.fragmentShader,
    } as unknown as WebGLProgramParametersWithUniforms;
    depth.onBeforeCompile(shader, null as never);
    expect(shader.uniforms.wSeeEye).toBe(see.eye);
    expect(shader.vertexShader).toContain('seeTreeShare( seeFoot, wSeeEye )');
    expect(shader.fragmentShader).toContain(`if ( vSeeShade > ${SEE_SHADOW.toFixed(3)} ) discard;`);
  });
});
