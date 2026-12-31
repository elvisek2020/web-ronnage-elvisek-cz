import {
  BufferGeometry,
  Float32BufferAttribute,
  MeshLambertMaterial,
  ShaderLib,
  Vector3,
  Vector4,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { describe, expect, it } from 'vitest';
import { createNearCircles } from './plant-forms';
import {
  NEAR_SEE_COLOR,
  SEE_CROWN,
  SEE_OTHERS_M,
  SEE_SHADOW,
  SEE_SHADOWMAP_VERTEX,
  SEE_POINTS,
  SEE_THROUGH_LIFT_M,
  SEE_THROUGH_M,
  createSeeThrough,
  dissolveInFront,
  dissolveRock,
  leafReach,
  lookThrough,
  rockShare,
  seeNearVertex,
  seeThroughShare,
  seeVertex,
  shadowSize,
  treeGone,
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
/** The declarations the vertex shader of merged trees gets (`seeTreeShare`, the twin of `treeGone`). */
const seeVertexPars = () => {
  const shader = { uniforms: {}, vertexShader: '#include <common>', fragmentShader: '' };
  dissolveInFront(
    shader as unknown as WebGLProgramParametersWithUniforms,
    createSeeThrough(),
    'merged',
  );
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
        const place = foot(0, eye.z + behind);
        expect(treeShare(eye, target, place), `${behind} m`).toBe(0);
        // Its shadow comes back over a few metres, so the nearer one has a little less of it.
        const shadow = treeShare(eye, target, place, SEE_THROUGH_M, SEE_SHADOW);
        expect(shadow, `shadow ${behind} m`).toBeLessThan(behind === 8 ? 0.2 : 1e-9);
      }
      // One whose crown reaches past the camera is in the picture and gone.
      expect(treeShare(eye, target, foot(0, eye.z - 1))).toBe(1);
    }
    expect(seeVertexPars()).toContain(
      'before *= 1.0 - seeEven( vec2( 0.000, -1.500 ), vec2( 2.000, 2.800 ), 0.000, 2.000, - t - part.y );',
    );
  });

  it('takes a tree and its shadow away over a stretch of the way, never in one frame', () => {
    // A run of 15 cm (one frame at 9 m/s) past a tree, at the usual and at a flat camera. Before December 2026 the whole shadow went in one.
    const step = 0.15;
    for (const [tilt, distance] of [
      [45, 22],
      [16, 12],
    ] as const) {
      const angle = (tilt * Math.PI) / 180;
      const eye = new Vector3(0, 1 + distance * Math.sin(angle), distance * Math.cos(angle));
      for (const beside of [0, 3, 6, 9]) {
        const largest = (ramp: typeof SEE_CROWN) => {
          let most = 0;
          for (let z = -20; z < 25; z += step) {
            const [a, b] = [z, z + step].map((at) =>
              treeShare(eye, target, foot(beside, at), SEE_THROUGH_M, ramp),
            ) as [number, number];
            most = Math.max(most, Math.abs(a - b));
          }
          return most;
        };
        expect(largest(SEE_CROWN), `crown ${tilt}° ${beside} m`).toBeLessThan(0.08);
        expect(largest(SEE_SHADOW), `shadow ${tilt}° ${beside} m`).toBeLessThan(0.06);
      }
    }
  });

  it('leaves a tree at rest whole or gone: the long ramps are for the way only', () => {
    const half = (motion: number) => {
      let places = 0;
      for (let x = -14; x <= 14; x += 0.5)
        for (let z = -8; z <= 22; z += 0.5) {
          const share = treeShare(camera, target, foot(x, z), SEE_THROUGH_M, SEE_CROWN, motion);
          if (share > 0.1 && share < 0.9) places++;
        }
      return places;
    };
    expect(half(0)).toBeLessThan(half(1) * 0.7);
    // Crown and shadow go together there.
    const place = foot(8.4, 4);
    expect(treeShare(camera, target, place, SEE_THROUGH_M, SEE_SHADOW, 0)).toBe(
      treeShare(camera, target, place, SEE_THROUGH_M, SEE_CROWN, 0),
    );
    expect(seeVertexPars()).toContain(
      'mix( smoothstep( 0.400, 0.600, share.y ), share.y, wSeeMotion )',
    );
  });

  it('feels when the character or the camera moves, and settles softly', () => {
    const see = createSeeThrough();
    const [eye, feet] = [camera.clone(), new Vector3()];
    const go = (frames: number, step: number, dtS = 1 / 60) => {
      for (let i = 0; i < frames; i++) {
        eye.x += step;
        feet.x += step;
        lookThrough(see, eye, feet, [], dtS);
      }
      return see.motion.value;
    };
    expect(go(30, 0)).toBe(0); // the first look at a place is at rest
    expect(go(6, 0.15)).toBeCloseTo(6 / 54);
    expect(go(60, 0.15)).toBe(1);
    expect(go(5, 0.01, 0)).toBe(1); // no time, no change
    expect(go(28, 0)).toBeCloseTo(0.5); // the way made without time counts in the first one
    expect(go(60, 0)).toBe(0);
    go(60, 0.15);
    expect(go(1, 40)).toBe(0); // a journey arrives at rest
    // Turning the camera round the character counts as well.
    eye.z += 0.2;
    lookThrough(see, eye, feet, [], 1 / 60);
    expect(see.motion.value).toBeGreaterThan(0);
  });

  it('opens softly for a tree right in front of a new target as well', () => {
    const near = foot(0, 5);
    expect(treeShare(camera, target, near, SEE_OTHERS_M)).toBe(1);
    expect(treeShare(camera, target, near, SEE_OTHERS_M * 0.2)).toBeCloseTo(0.2);
    expect(seeVertexPars()).toContain('float open = min( wSee[ i ].w / 3.500, 1.0 );');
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

  it('takes no short cut that changes a tree: the same as the plain formula everywhere around', () => {
    const gone = { crown: 0, shadow: 0 };
    let partly = 0;
    let seed = 7;
    const next = (from: number, to: number) =>
      from + ((seed = (seed * 16807) % 2147483647) / 2147483647) * (to - from);
    for (let n = 0; n < 4000; n++) {
      const eye = new Vector3(next(-12, 12), next(2, 24), next(4, 20));
      const place = new Vector3(next(-24, 24), next(-3, 3), next(-24, 28));
      const radius = n % 3 ? SEE_THROUGH_M : next(0.1, SEE_OTHERS_M);
      const motion = (n % 5) / 4;
      const point = new Vector4(target.x, target.y, target.z, radius);
      treeGone(eye, [point], motion, place.x, place.y, place.z, gone);
      const plain = [SEE_CROWN, SEE_SHADOW].map((ramp) =>
        treeShare(eye, target, place, radius, ramp, motion),
      );
      if ((plain[0] as number) > 0 && (plain[0] as number) < 1) partly++;
      expect(gone.crown).toBeCloseTo(plain[0] as number, 9);
      expect(gone.shadow).toBeCloseTo(plain[1] as number, 9);
    }
    expect(partly).toBeGreaterThan(200);
  });

  it('is off for a camera that looks at the land from afar', () => {
    const see = createSeeThrough();
    expect(see.value[0]?.w).toBe(0);
    lookThrough(see, new Vector3(0, 60, 200), new Vector3(0, 0, 0), [{ id: 3, x: 0, y: 0, z: 0 }]);
    expect(see.value.every((point) => point.w === 0)).toBe(true);
  });

  it('counts a near tree once a frame: any circle takes it, only the own one clears the way right before the camera', () => {
    const gone = { crown: 0, shadow: 0 };
    const own = new Vector4(target.x, target.y, target.z, SEE_THROUGH_M);
    const boar = new Vector4(-20, 1, -6, SEE_OTHERS_M);
    const off = new Vector4(0, 0, 0, 0);
    const of = (points: Vector4[], x: number, z: number, motion = 1) =>
      treeGone(camera, points, motion, x, 0, z, gone);
    // Before the boar, beside the way to the character.
    const before = [-14, 1] as const;
    expect(of([own], ...before).crown).toBe(0);
    expect(of([own, off, boar], ...before).crown).toBe(1);
    expect(of([own, off, boar], 0, 5).crown).toBe(1);
    expect(of([own, off, boar], 0, -20)).toEqual({ crown: 0, shadow: 0 });
    // Beside a low camera a tree hides nobody: it goes for the sake of the own character alone.
    const low = new Vector3(0, 5, 18);
    expect(treeGone(low, [own], 1, 9, 0, 12, gone).crown).toBe(1);
    expect(treeGone(low, [off, own], 1, 9, 0, 12, gone).crown).toBeLessThan(1);
    // Nobody to keep visible: every tree is whole.
    expect(of([off, off], 0, 5)).toEqual({ crown: 0, shadow: 0 });
    // The shadow at rest is there or not, on the way it follows evenly.
    expect(shadowSize({ crown: 0, shadow: 0.3 }, 0)).toBe(1);
    expect(shadowSize({ crown: 0, shadow: 0.7 }, 0)).toBe(0);
    expect(shadowSize({ crown: 0, shadow: 0.3 }, 1)).toBeCloseTo(0.7);
  });

  it('knows how far the points of a leaf may lie from its corners', () => {
    const geometry = new BufferGeometry();
    // Sides of 3, 4 and 5 m: the middle of the longest is 2.5 m from every corner.
    geometry.setAttribute(
      'position',
      new Float32BufferAttribute([0, 0, 0, 3, 0, 0, 0, 4, 0, 1, 0, 0], 3),
    );
    geometry.setIndex([0, 3, 0, 0, 1, 2]);
    expect(leafReach(geometry)).toBeCloseTo(5 / Math.sqrt(3));
    expect(leafReach(geometry)).toBeGreaterThan(2.5);
  });

  it('gives the leaves, the stem and the merged trees each only what they need', () => {
    const patched = (part: 'leaves' | 'stem' | 'merged') => {
      const shader = {
        uniforms: {} as Record<string, unknown>,
        vertexShader: '#include <common>\nvoid main() {}',
        fragmentShader:
          '#include <common>\nvoid main() {\n#include <clipping_planes_fragment>\n#include <color_fragment>\n}',
      } as unknown as WebGLProgramParametersWithUniforms;
      const see = createSeeThrough();
      dissolveInFront(shader, see, part);
      expect(shader.uniforms.wSee).toBe(see);
      expect(shader.uniforms.wSeeMotion).toBe(see.motion);
      expect(shader.fragmentShader).toContain('discard;');
      return shader;
    };
    const leaves = patched('leaves');
    const stem = patched('stem');
    const merged = patched('merged');
    // The share of a near tree is one number of its instance: neither the corners nor the points ask for it.
    expect(leaves.vertexShader + stem.vertexShader).not.toContain('seeTreeShare');
    expect(seeNearVertex('leaves')).toContain('vSeeGone = instanceColor.y;');
    expect(seeNearVertex('stem')).toContain('vSeeTree = vec4( instanceColor.y,');
    expect(NEAR_SEE_COLOR).toContain('vColor.rgb *= instanceColor.r;');
    expect(NEAR_SEE_COLOR).not.toContain('instanceColor.rgb');
    expect(merged.vertexShader).toContain('vec2 seeTreeShare( vec3 foot, vec3 eye )');
    expect(seeVertex('origin', 'true', 'false', '0.7')).toContain(
      'seeTreeShare( origin, cameraPosition )',
    );
    // A leaf no circle reaches, a tree that is gone and a stem have nothing to ask point by point.
    expect(leaves.fragmentShader).toContain('if ( vSeeReach > 0.0 ) for');
    expect(seeNearVertex('leaves')).toContain('vSeeReach = vSeeGone < 1.0 ? seeReach(');
    expect(stem.fragmentShader).not.toContain('for (');
    expect(merged.fragmentShader).toContain('if ( vSeeTree.x < 1.0 ) for');
    // Bushes, reeds and stones (−1 = no tree) are low and never give way.
    expect(merged.fragmentShader).toContain('if ( vSeeTree.x >= 0.0 ) {');
    expect(leaves.fragmentShader).not.toContain('SEE_CUT');
    for (const { fragmentShader } of [stem, merged]) {
      // Only the lid of the stump shows the wood: the stem above it turned pale all at once.
      expect(fragmentShader).toContain('abs( vSeeTree.y - 0.9955 ) < 0.0105');
      // … and it pales only as the stem above it goes: a whole trunk had a sawn disc through it.
      expect(fragmentShader).toContain('#define SEE_PALE smoothstep( 0.55, 1.0, vSeeTree.x )');
      // A stem goes above the cut and stays below it; only merged trees sink to it.
      expect(fragmentShader).toContain('vSeeTree.y > 1.006 ? vSeeTree.x : 0.0');
    }
    expect(seeNearVertex('stem')).not.toContain('mvPosition.y =');
    expect(seeVertex('origin', 'true', 'true', '0.7')).toContain('mvPosition.y =');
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

  it('draws the shadow of a hidden tree in to its stump, seen from the eye of the player and not of the sun', () => {
    const see = createSeeThrough();
    lookThrough(see, camera, new Vector3());
    expect(see.eye.value.toArray()).toEqual(camera.toArray());
    const bark = new MeshLambertMaterial();
    const form = {
      circles: createNearCircles(),
      at: new Vector3(),
      still: true,
      stem: 1.8,
      greens: false,
    };
    const depth = treeShadowMaterial(bark, new Vector3(), new Vector3(0, 0.45, 0), form);
    expect(treeShadowMaterial(bark, new Vector3(), new Vector3(), form)).toBe(depth);
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: ShaderLib.depth.vertexShader,
      fragmentShader: ShaderLib.depth.fragmentShader,
    } as unknown as WebGLProgramParametersWithUniforms;
    depth.onBeforeCompile(shader, null as never);
    // The size is counted for the whole tree from there (`treeGone`); here `cameraPosition` would be the sun.
    expect(shader.vertexShader).not.toContain('cameraPosition');
    expect(shader.vertexShader).toContain('wSeeStem < - 0.5 ? 1.0 : instanceColor.z');
    // It grows out of the foot while the near tree takes the place of the far one; a stone never gives way.
    expect(shader.uniforms.wNearReach).toBe(form.circles.reach);
    expect(shader.vertexShader).toContain('mix( seeFoot, mvPosition.xyz, plantNear(');
    expect(shader.vertexShader).toContain('mvPosition.xyz = seeLightPlace( mvPosition.xyz');
    // The stem sinks to the rim of its stump, whose radius it knows.
    expect(shader.uniforms.wSeeStem).toEqual({ value: 1.8 });
    expect(shader.vertexShader).toContain('seeStump( wSeeStem, seeHeart.y - seeFoot.y )');
    // Never a pattern in the shadow map: it lay on the ground like a net.
    expect(shader.fragmentShader).toBe(ShaderLib.depth.fragmentShader);
    // The tree on the picture looks for its shade at the same place, or its crown turned light while its shadow shrank.
    expect(SEE_SHADOWMAP_VERTEX).toContain('worldPosition.xyz = seeLightPlace( seeDrawn');
    // The lid of the stump never lies in the shade of its own stem.
    expect(SEE_SHADOWMAP_VERTEX).toContain('worldPosition.y += 24.000 * seeSize;');
    expect(SEE_SHADOWMAP_VERTEX).toContain('#include <shadowmap_vertex>');
  });
});
