/**
 * R2.3 (docs/modules/client-events.md „Řetěz“): the smoke over the fires of an event, seen from far away. One draw call for all of them;
 * every puff goes its way in the shader, so a frame costs nothing here. Its colour is a share of the colour of the fog: that one is
 * right by day, at night and on every preset already.
 */
import {
  Color,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
  type IUniform,
} from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { FX_BLENDING, FX_HEAD } from '../fx/shared';
import { drawOnceCovered } from '../warm-draw';

export interface PlumeSource {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Seconds of the layer at which it began to smoke and at which it was put out (null = it burns). */
  readonly bornS: number;
  readonly goneS: number | null;
}

/** Farther than this the smoke is haze (m); it fades over the last part of the way. */
export const PLUME_VIEW_M = 460;
/** One puff climbs so high in so long, and the wind takes it so far. */
const HEIGHT_M = 58;
export const PUFF_LIFE_S = 13;
const DRIFT_M = 20;
const SIZE_M = [1.5, 11] as const;
/** Seen from this near to that far (m) it grows from a veil to smoke; a puff this near to the camera is not drawn. */
const NEAR_M = [26, 70] as const;
const VEIL = 0.5;
const CLEAR_M = [6, 17] as const;
const PUFFS = { rich: 22, plain: 12 } as const;

const VERTEX = /* glsl */ `
${FX_HEAD}
attribute vec3 iPlace;
attribute vec4 iPuff; // seed, begin of its way (0-1), born, gone (far in the future = it burns)
uniform vec3 uWind;
uniform float uReach;
varying vec2 vAt;
varying float vAlpha;
varying float vAge;
varying float vHeight;
varying float vFar;
varying float vSeed;
void main() {
  float t = fract( uTime / ${PUFF_LIFE_S.toFixed(1)} + iPuff.y );
  float left = uTime - t * ${PUFF_LIFE_S.toFixed(1)}; // when this puff left the fire
  float there = step( iPuff.z, left ) * step( left, iPuff.w );
  float up = pow( t, 1.15 ) * ${HEIGHT_M.toFixed(1)} * ( 0.82 + 0.36 * fxPick( iPuff.x, 1.0 ) );
  float sway = ( fxPick( iPuff.x, 2.0 ) - 0.5 ) * 5.0 * t;
  vec3 at = iPlace + vec3( 0.0, 0.9 + up, 0.0 );
  at.xz += uWind.xz * ( pow( t, 1.35 ) * ${DRIFT_M.toFixed(1)} ) + vec2( - uWind.z, uWind.x ) * sway;
  float size = mix( ${SIZE_M[0].toFixed(1)}, ${SIZE_M[1].toFixed(1)}, pow( t, 0.7 ) );
  // Behind the far plane it is drawn on it, as large as it looks from here.
  float away = distance( iPlace, cameraPosition );
  float near = min( 1.0, uReach / max( away, 1.0 ) );
  at = cameraPosition + ( at - cameraPosition ) * near;
  vAt = position.xy * 2.0;
  vAge = t;
  vHeight = up;
  vSeed = iPuff.x;
  vFar = clamp( away / ${PLUME_VIEW_M.toFixed(1)}, 0.0, 1.0 );
  vAlpha = there * smoothstep( 0.0, 0.03, t ) * ( 1.0 - smoothstep( 0.45, 1.0, t ) ) * ( 1.0 - smoothstep( 0.78, 1.0, vFar ) );
  // Whoever fights beside the fire has to see: from near it is a veil, and no puff lies over the camera.
  vAlpha *= mix( ${VEIL.toFixed(2)}, 1.0, smoothstep( ${NEAR_M[0].toFixed(1)}, ${NEAR_M[1].toFixed(1)}, away ) );
  vAlpha *= smoothstep( ${CLEAR_M[0].toFixed(1)}, ${CLEAR_M[1].toFixed(1)}, distance( at, cameraPosition ) );
  vec4 mv = viewMatrix * vec4( at, 1.0 );
  mv.xy += position.xy * 2.0 * size * near * step( 0.002, vAlpha );
  gl_Position = projectionMatrix * mv;
}
`;

const FRAGMENT = /* glsl */ `
${FX_HEAD}
uniform vec3 uAir;
uniform vec3 uGlow;
varying vec2 vAt;
varying float vAlpha;
varying float vAge;
varying float vHeight;
varying float vFar;
varying float vSeed;
void main() {
  float r = length( vAt );
  if ( r > 1.0 || vAlpha < 0.002 ) discard;
  float rag = fxNoise( vAt * 1.9 + vec2( vSeed * 37.0, vAge * 3.0 ) ) * 0.65 + fxNoise( vAt * 4.3 - vSeed * 11.0 ) * 0.35;
  float a = smoothstep( 1.0, 0.2, r + ( rag - 0.5 ) * 0.75 ) * vAlpha * 0.7;
  // Soot below, thinner and paler above, and with the distance as pale as the air.
  // Wood smoke is brown, whatever the colour of the sky.
  vec3 soot = mix( vec3( dot( uAir, vec3( 0.3, 0.59, 0.11 ) ) ), uAir, 0.3 ) * vec3( 1.06, 0.95, 0.86 );
  vec3 color = soot * mix( 0.13, 0.5, clamp( smoothstep( 0.0, 0.85, vAge ) + ( rag - 0.5 ) * 0.3, 0.0, 1.0 ) );
  color = mix( color, uAir, vFar * 0.4 );
  color += uGlow * exp( - vHeight * 0.42 ) * ( 0.6 + 0.4 * rag );
  gl_FragColor = vec4( color, 1.0 );
  #include <colorspace_fragment>
  // Premultiplied only after the colours are those of the output: on \`low\` that is the screen itself.
  gl_FragColor = vec4( gl_FragColor.rgb * a, a );
}
`;

const BURNS_ON = 1e9;
const GLOW = new Color('#ff7a2a');

export class Plume {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly uniforms: Record<string, IUniform>;
  private puffs: number = PUFFS.rich;
  private sources: readonly PlumeSource[] = [];

  constructor(private readonly air: AtmosphereUniforms | null) {
    const geometry = new InstancedBufferGeometry();
    const plane = new PlaneGeometry(1, 1);
    geometry.index = plane.index;
    geometry.setAttribute('position', plane.getAttribute('position'));
    this.uniforms = {
      uTime: { value: 0 },
      uGain: { value: 1 },
      uDay: { value: 1 },
      uReach: { value: PLUME_VIEW_M },
      uWind: air?.uWind ?? { value: new Vector3(1, 0, 0) },
      uAir: air?.uFogColor ?? { value: new Color('#c2d9ec') },
      uGlow: { value: new Color() },
    };
    this.mesh = new Mesh(
      geometry,
      new ShaderMaterial({
        name: 'event-fires:smoke',
        uniforms: this.uniforms,
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        ...FX_BLENDING,
      }),
    );
    this.mesh.name = 'event-fires:smoke';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
    drawOnceCovered(this.mesh);
  }

  /** `reachM` = how far this preset draws anything. */
  setQuality(rich: boolean, reachM: number): void {
    this.uniforms.uReach!.value = reachM * 0.9;
    const puffs = rich ? PUFFS.rich : PUFFS.plain;
    if (puffs === this.puffs) return;
    this.puffs = puffs;
    this.setSources(this.sources);
  }

  setSources(sources: readonly PlumeSource[]): void {
    this.sources = sources;
    const { geometry } = this.mesh;
    const total = sources.length * this.puffs;
    this.mesh.visible = total > 0;
    geometry.instanceCount = total;
    if (total === 0) return;
    const place = new Float32Array(total * 3);
    const puff = new Float32Array(total * 4);
    sources.forEach(({ x, y, z, bornS, goneS }, s) => {
      for (let i = 0; i < this.puffs; i += 1) {
        const n = s * this.puffs + i;
        place.set([x, y, z], n * 3);
        puff.set([(n * 0.618) % 1, (i + 0.37 * s) / this.puffs, bornS, goneS ?? BURNS_ON], n * 4);
      }
    });
    // Rare (a fire began or went out): the old buffers go with the geometry.
    geometry.dispose();
    geometry.setAttribute('iPlace', new InstancedBufferAttribute(place, 3));
    geometry.setAttribute('iPuff', new InstancedBufferAttribute(puff, 4));
  }

  update(timeS: number): void {
    this.uniforms.uTime!.value = timeS;
    (this.uniforms.uGlow!.value as Color)
      .copy(GLOW)
      .multiplyScalar(0.06 + 0.5 * (this.air?.uNightLights.value ?? 0));
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
