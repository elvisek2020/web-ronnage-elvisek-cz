/**
 * M6.3 smoke over the roofs and sparks of the forge (docs/milestones/M6.3.md §6.3): one `Points` with
 * at most `SMOKE_MAX` sprites, all motion in the vertex shader from `uTime` and the wind. Every
 * sprite belongs to one source and lives its life in a loop; colours follow the scene light, so the
 * smoke is grey by day, dim at night and glows a little above the forge.
 */
import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Points,
  ShaderMaterial,
  Sphere,
  Vector3,
} from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { hash01 } from '../world/ground-palette';

export interface SmokeSource {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** `chimney` = thin house smoke, `forge` = thick and dark, `sparks` = glowing chips. */
  readonly kind: 'chimney' | 'forge' | 'sparks';
}

/** Most sprites (`M6.3.md` §6.3) and their share of `RenderQuality.particleBudget`. */
export const SMOKE_MAX = 220;
const SMOKE_BUDGET_SHARE = 0.1;
/** Not drawn farther than this from the camera (m). */
export const SMOKE_VIEW_M = 260;

const KINDS = { chimney: 0, forge: 1, sparks: 2 } as const;
/** Relative number of sprites of a source. */
const WEIGHT = { chimney: 1, forge: 1.8, sparks: 1.6 } as const;

/** Sprites for a particle budget (0 on `low`). Pure. */
export function smokeCount(particleBudget: number): number {
  return Math.min(SMOKE_MAX, Math.max(0, Math.floor(particleBudget * SMOKE_BUDGET_SHARE)));
}

/** Distributes `count` sprites over the sources by weight (every source gets at least one). Pure. */
export function smokeShares(sources: readonly SmokeSource[], count: number): number[] {
  if (count < sources.length) return sources.map((_, i) => (i < count ? 1 : 0));
  const total = sources.reduce((sum, source) => sum + WEIGHT[source.kind], 0);
  let rest = count;
  return sources.map((source, i) => {
    const left = sources.length - i - 1;
    const share =
      i === sources.length - 1
        ? rest
        : Math.min(Math.max(1, Math.floor((count * WEIGHT[source.kind]) / total)), rest - left);
    rest -= share;
    return share;
  });
}

const VERTEX = /* glsl */ `
attribute vec4 aSmoke; // kind, birth 0-1, side 0-1, size 0-1
uniform float uTime;
uniform vec3 uWind;
uniform vec3 uSunColor;
uniform vec3 uFogColor;
uniform float uLights;
uniform float uPixelScale;
varying vec4 vColor;
varying float vSpark;
varying float vSpin;
void main() {
  float kind = aSmoke.x;
  // One period for a whole plume: sprites that drift apart in age would clump and tear it.
  float period = kind > 1.5 ? 1.3 + aSmoke.w * 0.9 : kind > 0.5 ? 8.0 : 9.5;
  float age = fract( uTime / period + aSmoke.y );
  float a = aSmoke.z * 6.2831853;
  vec3 p = position;
  vec2 wind = uWind.xz * ( 0.5 + 1.6 * uWind.y );
  float size;
  if ( kind > 1.5 ) {
    p += vec3( sin( a ) * ( 0.2 + age ), 0.3 + age * 2.4 - age * age * 1.1, cos( a ) * ( 0.2 + age ) );
    size = 0.055;
    vColor = vec4( vec3( 1.0, 0.5, 0.16 ) * 3.0, ( 1.0 - age ) * step( 0.3, fract( aSmoke.y * 7.0 + uTime * 0.31 ) ) );
    vSpark = 1.0;
  } else {
    // Rises, slows down, leans with the wind and swells.
    float rise = ( kind > 0.5 ? 7.5 : 5.2 ) * ( age - 0.35 * age * age );
    p.y += rise;
    p.xz += wind * age * age * 4.0;
    p.x += sin( a + age * 5.0 ) * 0.35 * age;
    p.z += cos( a * 1.7 + age * 4.0 ) * 0.35 * age;
    size = ( kind > 0.5 ? 1.05 : 0.78 ) * ( 0.55 + age * 2.7 ) * ( 0.8 + 0.5 * aSmoke.w );
    float alpha = smoothstep( 0.0, 0.12, age ) * ( 1.0 - smoothstep( 0.3, 1.0, age ) );
    vec3 light = uSunColor * 0.2 + uFogColor * 0.6;
    vec3 grey = kind > 0.5 ? vec3( 0.42, 0.4, 0.4 ) : vec3( 0.95, 0.95, 1.0 );
    vColor = vec4( grey * light, alpha * ( kind > 0.5 ? 0.6 : 0.58 ) );
    if ( kind > 0.5 ) vColor.rgb += vec3( 0.5, 0.17, 0.04 ) * uLights * ( 1.0 - smoothstep( 0.0, 0.35, age ) );
    vSpark = 0.0;
  }
  vSpin = a + age * 1.5;
  vec4 mv = modelViewMatrix * vec4( p, 1.0 );
  float dist = -mv.z;
  vColor.a *= 1.0 - smoothstep( ${(SMOKE_VIEW_M * 0.65).toFixed(1)}, ${SMOKE_VIEW_M.toFixed(1)}, dist );
  vColor.a *= smoothstep( 1.0, 4.0, dist );
  gl_PointSize = vColor.a > 0.003 ? clamp( size * uPixelScale / max( dist, 0.5 ), 1.5, 220.0 ) : 0.0;
  gl_Position = projectionMatrix * mv;
  if ( vColor.a <= 0.003 ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
}
`;

const FRAGMENT = /* glsl */ `
varying vec4 vColor;
varying float vSpark;
varying float vSpin;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float a;
  if ( vSpark > 0.5 ) {
    a = exp( -dot( p, p ) * 4.0 );
  } else {
    // A few soft lobes instead of a round ball.
    float c = cos( vSpin ), s = sin( vSpin );
    p = vec2( c * p.x - s * p.y, s * p.x + c * p.y );
    float lobes = exp( -dot( p, p ) * 3.2 );
    lobes += 0.55 * exp( -dot( p - vec2( 0.34, 0.2 ), p - vec2( 0.34, 0.2 ) ) * 9.0 );
    lobes += 0.45 * exp( -dot( p + vec2( 0.3, 0.26 ), p + vec2( 0.3, 0.26 ) ) * 11.0 );
    a = lobes * ( 1.0 - smoothstep( 0.7, 1.0, length( p ) ) );
  }
  float alpha = clamp( a, 0.0, 1.0 ) * vColor.a;
  if ( alpha < 0.003 ) discard;
  gl_FragColor = vec4( vColor.rgb * alpha, vSpark > 0.5 ? 0.0 : alpha );
  #include <colorspace_fragment>
}
`;

export interface TownSmoke {
  readonly points: Points;
  /** Sprites from the particle budget (0 = hidden). */
  setBudget(particleBudget: number): void;
  dispose(): void;
}

export function createSmoke(
  sources: readonly SmokeSource[],
  uniforms: Pick<
    AtmosphereUniforms,
    'uTime' | 'uWind' | 'uSunColor' | 'uFogColor' | 'uNightLights'
  >,
): TownSmoke | null {
  if (sources.length === 0) return null;
  const geometry = new BufferGeometry();
  const pixelScale = { value: 900 };
  const material = new ShaderMaterial({
    name: 'town:smoke',
    uniforms: {
      uTime: uniforms.uTime,
      uWind: uniforms.uWind,
      uSunColor: uniforms.uSunColor,
      uFogColor: uniforms.uFogColor,
      uLights: uniforms.uNightLights,
      uPixelScale: pixelScale,
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    blendSrcAlpha: OneFactor,
    blendDstAlpha: OneMinusSrcAlphaFactor,
  });
  const centre = sources
    .reduce<Vector3>((sum, s) => sum.add(new Vector3(s.x, s.y, s.z)), new Vector3())
    .divideScalar(sources.length);
  const reach = Math.max(...sources.map((s) => Math.hypot(s.x - centre.x, s.z - centre.z)));
  geometry.boundingSphere = new Sphere(centre, reach + 14);
  const points = new Points(geometry, material);
  points.name = 'town:smoke';
  points.renderOrder = 19;
  points.visible = false;
  // The renderer's point scale: drawing buffer height / (2 tan(fov / 2)).
  points.onBeforeRender = (renderer, _scene, camera) => {
    const height = renderer.getRenderTarget()?.height ?? renderer.domElement.height;
    pixelScale.value = (height * (camera.projectionMatrix.elements[5] ?? 2)) / 2;
  };
  let built = -1;
  return {
    points,
    setBudget(particleBudget) {
      const count = smokeCount(particleBudget);
      points.visible = count > 0;
      if (count === built || count === 0) return;
      built = count;
      const positions = new Float32Array(count * 3);
      const data = new Float32Array(count * 4);
      let n = 0;
      smokeShares(sources, count).forEach((share, s) => {
        const source = sources[s]!;
        for (let k = 0; k < share; k++, n++) {
          positions.set([source.x, source.y, source.z], n * 3);
          data.set(
            [
              KINDS[source.kind],
              // Even births along the life, so a plume never pulses.
              ((k + hash01(s, k, 3) * 0.35) / share + hash01(s, 0, 6)) % 1,
              hash01(s, k, 4),
              hash01(s, k, 5),
            ],
            n * 4,
          );
        }
      });
      geometry.setAttribute('position', new BufferAttribute(positions, 3));
      geometry.setAttribute('aSmoke', new BufferAttribute(data, 4));
      geometry.setDrawRange(0, count);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      points.removeFromParent();
    },
  };
}
