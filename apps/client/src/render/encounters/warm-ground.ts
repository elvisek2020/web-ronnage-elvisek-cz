/**
 * V1 (docs/milestones/V1.md §7, design §4): the place where something dreams: warm, cracked ground that breathes with the mountain, and a thin smoke over it. It
 * must not look like ground that burns: no edge, no bright skin, nothing that moves but the breath. Only whoever may wake it has it on the picture. Two draw calls.
 */
import { Color, DoubleSide, Mesh, PlaneGeometry, ShaderMaterial, type BufferGeometry } from 'three';
import { nightLightLevel } from '../atmosphere/night-lights';
import { FX_HEAD } from '../fx/shared';
import { markNet } from '../ground-marks/net';
import { drawOnceCovered } from '../warm-draw';
import { TERRAIN_VOLCANO } from '../world/crater-net';
import type { LayerFrame } from '../world-layer';

const RADIUS_M = 2.5;
const NET_M = 0.5;
const SMOKE_M = { width: 1.7, height: 3.6 } as const;
/** Its breath without a volcano in the content (radians a second). */
const BREATH = (Math.PI * 2) / 13;
/** The plate over it (m). */
export const WARM_PLATE_M = 2.1;
/** Comes and goes in this time (1/s). */
const RATE = 0.8;

const GROUND_VERTEX = /* glsl */ `
attribute vec2 at;
varying vec2 vAt;
void main() {
  vAt = at;
  vec4 mv = modelViewMatrix * vec4( position.x, position.y + 0.06, position.z, 1.0 );
  mv.xyz *= 1.0 - 0.25 / max( - mv.z, 2.0 );
  gl_Position = projectionMatrix * mv;
}
`;
const GROUND_FRAGMENT = /* glsl */ `
${FX_HEAD}
uniform float uShown;
uniform float uBreath;
uniform vec3 uEmber;
varying vec2 vAt;
// Distance to the nearest gap between plates.
vec2 pick( vec2 p ) { return vec2( fxHash( p + 0.17 ), fxHash( p + 7.31 ) ); }
float gapAt( vec2 p ) {
  vec2 cell = floor( p );
  vec2 f = fract( p );
  vec2 nearest = vec2( 0.0 );
  float best = 8.0;
  for ( int j = -1; j <= 1; j ++ ) for ( int i = -1; i <= 1; i ++ ) {
    vec2 g = vec2( float( i ), float( j ) );
    vec2 to = g + 0.15 + 0.7 * pick( cell + g ) - f;
    if ( dot( to, to ) < best ) { best = dot( to, to ); nearest = to; }
  }
  float gap = 8.0;
  for ( int j = -2; j <= 2; j ++ ) for ( int i = -2; i <= 2; i ++ ) {
    vec2 g = vec2( float( i ), float( j ) );
    vec2 to = g + 0.15 + 0.7 * pick( cell + g ) - f;
    vec2 apart = to - nearest;
    if ( dot( apart, apart ) > 0.0001 ) gap = min( gap, dot( 0.5 * ( nearest + to ), normalize( apart ) ) );
  }
  return gap;
}
void main() {
  float r = length( vAt ) / ${RADIUS_M.toFixed(2)};
  float ragged = r + ( fxNoise( vAt * 1.6 ) - 0.5 ) * 0.34;
  float here = 1.0 - smoothstep( 0.45, 0.96, ragged );
  if ( here <= 0.0 ) discard;
  float gap = gapAt( vAt * 1.35 + 0.3 * fxNoise( vAt * 3.0 ) );
  float crack = 1.0 - smoothstep( 0.03, 0.075, gap );
  float halo = exp( - gap * 9.0 );
  float middle = 1.0 - smoothstep( 0.15, 0.8, r );
  float warm = middle * ( 0.3 + 0.7 * uBreath );
  vec3 color = mix( vec3( 0.075, 0.06, 0.06 ), vec3( 0.02 ), crack ) * uDay;
  color += uEmber * ( crack * 0.95 + halo * 0.3 ) * warm;
  gl_FragColor = vec4( color, here * ( 0.6 + 0.3 * crack ) * uShown );
  #include <colorspace_fragment>
}
`;

const SMOKE_VERTEX = /* glsl */ `
varying vec2 vAt;
void main() {
  vAt = vec2( position.x * 2.0, position.y + 0.5 );
  // Upright, turned to the camera only round the vertical; seen from above it leans back.
  vec3 place = modelMatrix[ 3 ].xyz;
  vec3 away = cameraPosition - place;
  vec3 side = normalize( vec3( away.z, 0.0, - away.x ) + vec3( 1e-4, 0.0, 0.0 ) );
  vec3 at = place + side * position.x * ${SMOKE_M.width.toFixed(2)};
  at.y += vAt.y * ${SMOKE_M.height.toFixed(2)};
  at -= normalize( vec3( away.x, 0.0, away.z ) + 1e-4 ) * vAt.y * 1.1;
  gl_Position = projectionMatrix * viewMatrix * vec4( at, 1.0 );
}
`;
const SMOKE_FRAGMENT = /* glsl */ `
${FX_HEAD}
uniform float uShown;
uniform float uBreath;
uniform vec3 uEmber;
varying vec2 vAt;
void main() {
  float y = vAt.y;
  float sway = ( fxNoise( vec2( 4.0, y * 1.9 - uTime * 0.42 ) ) - 0.5 ) * 1.3 * y;
  float x = vAt.x - sway;
  float thread = 1.0 - smoothstep( 0.0, 0.16 + 0.6 * y, abs( x ) );
  float puff = fxNoise( vec2( x * 2.6 + 5.0, y * 4.2 - uTime * 0.7 ) ) * 0.75 + 0.35;
  float cover = thread * puff * smoothstep( 0.0, 0.12, y ) * ( 1.0 - smoothstep( 0.45, 1.0, y ) );
  // Lit from below by what glows there.
  // Dark against pale ash by day, pale against the night.
  vec3 color = mix( vec3( 0.17, 0.16, 0.17 ), vec3( 0.075, 0.066, 0.066 ), uDay ) + uEmber * 0.5 * exp( - y * 7.0 ) * uBreath;
  gl_FragColor = vec4( color, min( cover * ( 0.75 + 0.3 * uBreath ), 0.75 ) * uShown );
  #include <colorspace_fragment>
}
`;

/** 0 = the mountain has breathed out, 1 = in: the same breath as that of its veins (`world/crater-net.ts`). */
const breathAt = (timeS: number): number =>
  0.5 + 0.5 * Math.sin(timeS * (TERRAIN_VOLCANO.uVolcanoBreath.value.x || BREATH));

type Part = Mesh<BufferGeometry, ShaderMaterial>;

export class WarmGround {
  private readonly ground: Part;
  private readonly smoke: Part;
  private shown = 0;

  constructor(
    private readonly x: number,
    private readonly z: number,
  ) {
    const part = (
      name: string,
      geometry: BufferGeometry,
      vertexShader: string,
      fragmentShader: string,
    ): Part => {
      const mesh: Part = new Mesh(
        geometry,
        new ShaderMaterial({
          name,
          uniforms: {
            uTime: { value: 0 },
            uGain: { value: 1 },
            uDay: { value: 1 },
            uShown: { value: 0 },
            uBreath: { value: 0 },
            uEmber: { value: new Color('#ff7a2c') },
          },
          vertexShader,
          fragmentShader,
          transparent: true,
          depthWrite: false,
          fog: false,
          side: DoubleSide,
        }),
      );
      mesh.name = name;
      mesh.visible = false;
      return drawOnceCovered(mesh);
    };
    this.ground = part('warm-ground', new PlaneGeometry(), GROUND_VERTEX, GROUND_FRAGMENT);
    this.smoke = part('warm-ground:smoke', new PlaneGeometry(), SMOKE_VERTEX, SMOKE_FRAGMENT);
    this.smoke.frustumCulled = false;
    // Over the ground, under every mark of a fight; the smoke over all of them.
    this.ground.renderOrder = 2.2;
    this.smoke.renderOrder = 5;
  }

  get meshes(): readonly Mesh[] {
    return [this.ground, this.smoke];
  }

  place(heightAt: LayerFrame['heightAt']): number {
    const { x, z } = this;
    const mark = { shape: { kind: 'circle' as const, r: RADIUS_M }, x, z, heading: 0 };
    const { geometry, y } = markNet(mark, heightAt, NET_M);
    this.ground.geometry.dispose();
    this.ground.geometry = geometry;
    this.ground.position.set(x, y, z);
    this.smoke.position.set(x, y + 0.05, z);
    return y;
  }

  /** `strength`: 0 = there is nothing, 1 = it calls; `now` = it was so before anybody looked. */
  update(strength: number, near: boolean, timeS: number, dtS: number, now: boolean): void {
    const step = now ? 1 : dtS * RATE;
    this.shown += Math.min(Math.max(strength - this.shown, -step), step);
    const breath = breathAt(timeS);
    const day = 1 - 0.75 * Math.min(1, nightLightLevel());
    for (const mesh of [this.ground, this.smoke]) {
      // The smoke is the first to go.
      const shown = mesh === this.smoke ? Math.max(this.shown * 2 - 1, 0) : this.shown;
      mesh.visible = near && shown > 0;
      const { uBreath, uDay, uShown, uTime } = mesh.material.uniforms;
      uTime!.value = timeS;
      uDay!.value = day;
      uShown!.value = shown;
      uBreath!.value = breath;
    }
  }

  dispose(): void {
    for (const mesh of [this.ground, this.smoke]) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
