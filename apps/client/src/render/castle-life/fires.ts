/**
 * H1 (docs/modules/client-castle-life.md): the fires of the castle that a character has lit: the great hearth of the hall and the baskets on the four bastions. One
 * draw call for all of them, light laid over the picture (`fx/shared.ts`), the same on every preset.
 */
import {
  DoubleSide,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
} from 'three';
import { FX_BLENDING, FX_HEAD } from '../fx/shared';

export interface Fire {
  readonly x: number;
  /** Foot of the flames. */
  readonly y: number;
  readonly z: number;
  readonly wide: number;
  readonly high: number;
  /** 0 = out, 1 = as high as it gets. */
  readonly power: number;
}

const VERTEX = /* glsl */ `
attribute vec4 iPlace; // x, y, z, width
attribute vec2 iFire;  // height, power
varying vec2 vAt;
varying float vPower;
varying float vOwn;
void main() {
  vAt = vec2( position.x * 2.0, position.y + 0.5 );
  vPower = iFire.y;
  vOwn = fract( iPlace.x * 0.37 + iPlace.z * 0.71 );
  // Upright, turned to the camera only round the vertical; seen from above it leans back, or it would be a line.
  vec3 away = cameraPosition - iPlace.xyz;
  vec3 side = normalize( vec3( away.z, 0.0, - away.x ) + vec3( 1e-4, 0.0, 0.0 ) );
  vec3 at = iPlace.xyz + side * position.x * iPlace.w;
  at.y += vAt.y * iFire.x * ( 0.3 + 0.7 * iFire.y );
  at -= normalize( vec3( away.x, 0.0, away.z ) + 1e-4 ) * vAt.y * iFire.x * 0.22;
  gl_Position = projectionMatrix * viewMatrix * vec4( at, 1.0 );
}
`;
const FRAGMENT = /* glsl */ `
${FX_HEAD}
varying vec2 vAt;
varying float vPower;
varying float vOwn;
void main() {
  if ( vPower < 0.02 ) discard;
  float x = vAt.x;
  float y = vAt.y;
  float t = uTime + vOwn * 40.0;
  float lick = fxNoise( vec2( x * 2.4 + vOwn * 9.0, y * 2.6 - t * 2.3 ) ) - 0.5;
  float fine = fxNoise( vec2( x * 5.5 - 9.0, y * 5.0 - t * 3.6 ) ) - 0.5;
  x += ( lick * 0.75 + fine * 0.3 ) * ( 0.25 + y );
  float body = 0.0;
  for ( int i = 0; i < 3; i ++ ) {
    float own = float( i ) - 1.0;
    float tall = i == 1 ? 1.0 : 0.62 + 0.12 * sin( t * 2.7 + own * 2.0 );
    float up = y / tall;
    float wide = ( i == 1 ? 0.46 : 0.3 ) * pow( max( 1.0 - up, 0.0 ), 0.72 ) * ( 0.75 + 0.6 * min( up * 4.0, 1.0 ) );
    body = max( body, ( 1.0 - abs( x - own * 0.36 ) / max( wide, 0.02 ) ) * step( up, 1.0 ) );
  }
  body = clamp( body + ( lick + fine ) * 0.5 * y, 0.0, 1.0 );
  body *= ( 1.0 - smoothstep( 0.7, 1.0, abs( vAt.x ) ) ) * ( 1.0 - smoothstep( 0.8, 1.0, y ) );
  if ( body <= 0.01 ) discard;
  float heart = smoothstep( 0.35, 0.95, body ) * ( 1.0 - y * 0.75 );
  vec3 color = mix( vec3( 1.0, 0.25, 0.03 ), vec3( 1.0, 0.78, 0.3 ), heart );
  float a = smoothstep( 0.0, 0.42, body ) * ( 1.0 - smoothstep( 0.55, 1.0, y ) * 0.7 ) * min( vPower * 1.6, 1.0 );
  gl_FragColor = vec4( color * uGain * ( 0.85 + 0.5 * heart ), 1.0 );
  #include <colorspace_fragment>
  gl_FragColor = vec4( gl_FragColor.rgb * a, a * 0.62 );
}
`;

export class Fires {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly places: InstancedBufferAttribute;
  private readonly fires: InstancedBufferAttribute;

  constructor(private readonly most: number) {
    const plane = new PlaneGeometry(1, 1);
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(plane.getIndex());
    geometry.setAttribute('position', plane.getAttribute('position'));
    this.places = new InstancedBufferAttribute(new Float32Array(most * 4), 4);
    this.fires = new InstancedBufferAttribute(new Float32Array(most * 2), 2);
    this.places.setUsage(DynamicDrawUsage);
    this.fires.setUsage(DynamicDrawUsage);
    geometry.setAttribute('iPlace', this.places);
    geometry.setAttribute('iFire', this.fires);
    geometry.instanceCount = 0;
    this.mesh = new Mesh(
      geometry,
      new ShaderMaterial({
        name: 'castle-life:fires',
        uniforms: { uTime: { value: 0 }, uGain: { value: 1 }, uDay: { value: 1 } },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        side: DoubleSide,
        ...FX_BLENDING,
      }),
    );
    this.mesh.name = 'castle-life:fires';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  update(all: readonly Fire[], timeS: number, gain: number): void {
    const { uGain, uTime } = this.mesh.material.uniforms;
    uTime!.value = timeS;
    uGain!.value = gain;
    let count = 0;
    for (const { high, power, wide, x, y, z } of all) {
      if (power <= 0.02 || count >= this.most) continue;
      this.places.setXYZW(count, x, y, z, wide);
      this.fires.setXY(count, high, power);
      count += 1;
    }
    this.mesh.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
    if (count === 0) return;
    this.places.needsUpdate = true;
    this.fires.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
