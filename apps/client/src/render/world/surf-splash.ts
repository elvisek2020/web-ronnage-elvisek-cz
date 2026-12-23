/**
 * M6.3 breakers on the sea stacks in rough weather (docs/modules/client-render-world.md, "Pobřeží"): every
 * few seconds a wave bursts on the open side of a stack, throws a fan of spray up its flank and falls back.
 * The stacks take turns, so there is always one in the air. One draw call, invisible in dry weather. The
 * particles are pure and deterministic (tested); all motion happens in the vertex shader.
 */
import {
  BufferGeometry,
  Float32BufferAttribute,
  Points,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  type DataTexture,
} from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { hash01 } from './ground-palette';
import { glowTexture } from './landmarks';
import { cragRadiusAt, type SeaCrag } from './sea-rocks';

/** Only stacks of this radius break a wave (m), and at most so many of them. */
const MIN_RADIUS_M = 2;
const MAX_STACKS = 8;
const DROPS = 34;
/** One wave per stack every so many seconds; the burst takes this share of it. */
const PERIOD_S = 6.5;
const BURST_SHARE = 0.42;
/** Wetness from which the sea is rough. */
const ROUGH_WETNESS = 0.05;

export interface SplashArrays {
  readonly positions: Float32Array;
  /** Throw (m/s: x, up, z) and size (m). */
  readonly throws: Float32Array;
  /** Turn of the stack (0–1 of the period) and a delay inside the burst. */
  readonly turns: Float32Array;
}

/** Spray of the stacks. Pure. */
export function buildSplashes(crags: readonly SeaCrag[], level: number): SplashArrays {
  const stacks = crags
    .filter((crag) => crag.radius >= MIN_RADIUS_M)
    .sort((a, b) => b.radius - a.radius)
    .slice(0, MAX_STACKS);
  const positions: number[] = [];
  const throws: number[] = [];
  const turns: number[] = [];
  stacks.forEach((crag, k) => {
    for (let i = 0; i < DROPS; i++) {
      const r = (salt: number) => hash01(i + k * 91, salt, 951);
      // The swell comes from the south, splits on the rock and shoots up highest at its shoulders.
      const turn = (r(0) - 0.5) * 3.7;
      const angle = Math.PI / 2 + turn;
      const middle = 0.62 + 0.38 * Math.abs(Math.sin(turn));
      const reach = cragRadiusAt(crag, angle, 0) * (0.95 + 0.12 * r(1));
      positions.push(
        crag.x + Math.cos(angle) * reach,
        level + 0.1,
        crag.z + Math.sin(angle) * reach,
      );
      const up = (3.6 + 0.6 * Math.min(crag.height, 9)) * (0.45 + 0.55 * r(2)) * middle;
      throws.push(
        Math.cos(angle) * (0.6 + 2 * r(3)),
        up,
        Math.sin(angle) * (0.6 + 2 * r(3)),
        (1.3 + 1.7 * r(4)) * Math.min(0.6 + crag.radius * 0.14, 1.4),
      );
      turns.push((k / stacks.length + 0.72) % 1, 0.12 * r(5));
    }
  });
  return {
    positions: Float32Array.from(positions),
    throws: Float32Array.from(throws),
    turns: Float32Array.from(turns),
  };
}

const VERTEX = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec4 splashThrow;
attribute vec2 splashTurn;
uniform float uSplashTime;
varying float vSplash;
void main() {
  float turn = fract(uSplashTime / ${PERIOD_S.toFixed(1)} + splashTurn.x) / ${BURST_SHARE.toFixed(2)} - splashTurn.y;
  float t = clamp(turn, 0.0, 1.0);
  float seconds = t * ${(PERIOD_S * BURST_SHARE).toFixed(2)};
  vec3 p = position + splashThrow.xyz * seconds;
  p.y = max(p.y - 2.4 * seconds * seconds, position.y - 0.2);
  vSplash = turn <= 0.0 || turn >= 1.0 ? 0.0 : smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.35, 1.0, t));
  vec4 mvPosition = modelViewMatrix * vec4( p, 1.0 );
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = vSplash > 0.0 ? 900.0 * splashThrow.w * (0.7 + 1.5 * t) / max(-mvPosition.z, 1.0) : 0.0;
  #include <fog_vertex>
}
`;

const FRAGMENT = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform sampler2D uSplashMap;
uniform vec3 uSplashColor;
uniform float uSplashRough;
varying float vSplash;
void main() {
  float a = texture2D(uSplashMap, gl_PointCoord).a;
  gl_FragColor = vec4(uSplashColor * 1.35 + 0.035, a * vSplash * uSplashRough * 0.62);
  if (gl_FragColor.a < 0.004) discard;
  #include <fog_fragment>
}
`;

export interface SurfSplash {
  readonly points: Points<BufferGeometry, ShaderMaterial>;
  setAnimated(animated: boolean): void;
  /** Every frame. Must not allocate. */
  update(): void;
  dispose(): void;
}

export function createSurfSplash(
  crags: readonly SeaCrag[],
  level: number,
  uniforms: AtmosphereUniforms,
): SurfSplash {
  const arrays = buildSplashes(crags, level);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(arrays.positions, 3));
  geometry.setAttribute('splashThrow', new Float32BufferAttribute(arrays.throws, 4));
  geometry.setAttribute('splashTurn', new Float32BufferAttribute(arrays.turns, 2));
  geometry.computeBoundingSphere();
  if (geometry.boundingSphere) geometry.boundingSphere.radius += 10;
  const texture: DataTexture = glowTexture();
  const rough = { value: 0 };
  const material = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      ...UniformsUtils.clone(UniformsLib.fog),
      uSplashTime: uniforms.uTime,
      uSplashColor: uniforms.uFogColor,
      uSplashRough: rough,
      uSplashMap: { value: texture },
    },
    transparent: true,
    depthWrite: false,
    fog: true,
  });
  material.name = 'sea:splash';
  const points = new Points(geometry, material);
  points.name = 'sea:splash';
  points.renderOrder = 3;
  points.visible = false;
  let animated = false;
  return {
    points,
    setAnimated(next) {
      animated = next;
    },
    update() {
      rough.value = Math.min(uniforms.uWetness.value * 1.6, 1);
      points.visible =
        animated && arrays.positions.length > 0 && uniforms.uWetness.value > ROUGH_WETNESS;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      texture.dispose();
      points.removeFromParent();
    },
  };
}
