/**
 * M6.2 round 4 warm light pools (docs/milestones/M6.2.md §18.6): soft additive ground decals under
 * lit windows and doors of the settlements, so a night town shows warm pools of light on the
 * ground (W4's point-light pool only lights the nearest few lanterns). One merged mesh of flat
 * quads per look, faded in with the night level (`PROP_GLOW_UNIFORMS.propNightLights`) and out
 * with the camera distance; the blend multiplies the ground colour (light, not paint), no fog
 * (they fade before the fog matters). Pure geometry builder plus a shared material.
 */
import {
  AddEquation,
  BufferGeometry,
  CustomBlending,
  DstColorFactor,
  OneFactor,
  Color,
  Float32BufferAttribute,
  Mesh,
  ShaderMaterial,
  Uint32BufferAttribute,
} from 'three';
import { PROP_GLOW_UNIFORMS } from '../props';

/** One pool: centre on the ground (world), radius (m) and relative strength. */
export interface LightPool {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly strength: number;
}

/**
 * Pool colour (linear) and peak gain at night. The pool LIGHTS the ground it lies on: the blend
 * adds `ground × colour × gain` (dst·src + dst), so grass stays grass, just warmly lit, and
 * overlapping pools never blow out to white.
 */
export const POOL_COLOR = new Color(1, 0.42, 0.1);
export const POOL_STRENGTH = 3.2;
/** Pools fade out between these camera distances (m). */
export const POOL_FADE_M: readonly [number, number] = [140, 260];
/** Height of the decal above the ground (m). */
export const POOL_LIFT_M = 0.07;

/** Merged quads of `pools` (position + uv in −1…1 + strength). Null without pools. Pure. */
export function lightPoolGeometry(pools: readonly LightPool[]): BufferGeometry | null {
  if (pools.length === 0) return null;
  const positions = new Float32Array(pools.length * 4 * 3);
  const uvs = new Float32Array(pools.length * 4 * 2);
  const strengths = new Float32Array(pools.length * 4);
  const index = new Uint32Array(pools.length * 6);
  pools.forEach((pool, i) => {
    const corners = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const;
    corners.forEach(([u, v], c) => {
      const k = i * 4 + c;
      positions[k * 3] = pool.x + u * pool.radius;
      positions[k * 3 + 1] = pool.y + POOL_LIFT_M;
      positions[k * 3 + 2] = pool.z + v * pool.radius;
      uvs[k * 2] = u;
      uvs[k * 2 + 1] = v;
      strengths[k] = pool.strength;
    });
    index.set([i * 4, i * 4 + 2, i * 4 + 1, i * 4, i * 4 + 3, i * 4 + 2], i * 6);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('poolStrength', new Float32BufferAttribute(strengths, 1));
  geometry.setIndex(new Uint32BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

let shared: ShaderMaterial | null = null;

/** The shared additive pool material (never disposed: one small program). */
export function lightPoolMaterial(): ShaderMaterial {
  if (shared) return shared;
  shared = new ShaderMaterial({
    name: 'props:light-pool',
    uniforms: {
      propNightLights: PROP_GLOW_UNIFORMS.propNightLights,
      uPoolColor: { value: POOL_COLOR.clone().multiplyScalar(POOL_STRENGTH) },
    },
    vertexShader: /* glsl */ `
      attribute float poolStrength;
      varying vec2 vPoolUv;
      varying float vPoolStrength;
      varying float vPoolFade;
      void main() {
        vPoolUv = uv;
        vPoolStrength = poolStrength;
        vec4 world = modelMatrix * vec4(position, 1.0);
        float d = distance(world.xyz, cameraPosition);
        vPoolFade = 1.0 - smoothstep(${POOL_FADE_M[0].toFixed(1)}, ${POOL_FADE_M[1].toFixed(1)}, d);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float propNightLights;
      uniform vec3 uPoolColor;
      varying vec2 vPoolUv;
      varying float vPoolStrength;
      varying float vPoolFade;
      void main() {
        float r = length(vPoolUv);
        if (r >= 1.0) discard;
        float falloff = (1.0 - r * r);
        falloff *= falloff * falloff;
        gl_FragColor = vec4(uPoolColor * falloff * vPoolStrength * propNightLights * vPoolFade, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: CustomBlending,
    blendEquation: AddEquation,
    blendSrc: DstColorFactor,
    blendDst: OneFactor,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  return shared;
}

/** A pool mesh for `pools` (null without pools); the caller owns and disposes the geometry. */
export function lightPoolMesh(pools: readonly LightPool[], name: string): Mesh | null {
  const geometry = lightPoolGeometry(pools);
  if (!geometry) return null;
  const mesh = new Mesh(geometry, lightPoolMaterial());
  mesh.name = name;
  mesh.renderOrder = 2;
  mesh.frustumCulled = true;
  return mesh;
}
