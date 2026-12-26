/**
 * R2.4 (docs/modules/client-portals.md): the light in an arch. One draw call for all arches of the zone: a sheet in the opening and a
 * sign on the ground before it. **Shape and movement say how it stands with the gate, colour only helps:** nothing = it sleeps; a
 * narrow slit that breathes, with signs that climb up the stones = it calls; a whole curtain with slow rings = it is open. The same on every
 * preset. Presentation numbers only.
 */
import {
  Color,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3,
  type DataTexture,
} from 'three';
import { createRuneTexture } from '../fx/runes';
import { FX_BLENDING, FX_HEAD, FX_RUNE } from '../fx/shared';
import { drawOnceCovered } from '../warm-draw';

/** The opening of `ruin_arch` at scale 1 (m): half its width, where the round part begins, its top. The stones hide what is too much. */
export const OPENING = { half: 2.35, spring: 3.4, top: 5.9 } as const;
/** The sign on the ground (m). */
const SIGN_M = 2.5;
const LIGHT = new Color('#8ff5e4');
const DEEP = new Color('#0a5a5c');

export interface Gate {
  readonly x: number;
  /** Ground height. */
  readonly y: number;
  readonly z: number;
  /** Radians round +Y, like the prop of the arch. */
  readonly rot: number;
  readonly scale: number;
  readonly normal: Vector3;
}
/** 0–1 each. */
export interface GateLight {
  readonly calling: number;
  readonly open: number;
  /** Somebody goes through: how far the channel is. */
  readonly surge: number;
}

const VERTEX = /* glsl */ `
attribute vec4 iRowX;
attribute vec4 iRowY;
attribute vec4 iRowZ;
attribute vec2 iKind; // 0 = sheet, 1 = sign on the ground; seed
attribute vec3 iLight; // calling, open, surge
varying vec2 vAt;
varying vec2 vKind;
varying vec3 vLight;
void main() {
  vKind = iKind;
  vLight = iLight;
  vec4 local;
  if ( iKind.x < 0.5 ) {
    vAt = vec2( position.x * 2.0 * ${OPENING.half.toFixed(2)}, ( position.y + 0.5 ) * ${OPENING.top.toFixed(2)} );
    local = vec4( vAt, 0.0, 1.0 );
  } else {
    vAt = position.xy * 2.0;
    local = vec4( position.x, 0.0, position.y, 1.0 );
  }
  vec4 world = vec4( dot( iRowX, local ), dot( iRowY, local ), dot( iRowZ, local ), 1.0 );
  vec4 mv = viewMatrix * world;
  // A hand towards the camera: bumps of the ground do not cut the sign.
  mv.xyz *= 1.0 - iKind.x * 0.35 / max( - mv.z, 2.0 );
  gl_Position = projectionMatrix * mv;
  if ( iLight.x + iLight.y + iLight.z < 0.002 ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
}
`;

const FRAGMENT = /* glsl */ `
${FX_HEAD}
${FX_RUNE}
uniform vec3 uBright;
uniform vec3 uDeep;
varying vec2 vAt;
varying vec2 vKind;
varying vec3 vLight;
const float HALF = ${OPENING.half.toFixed(2)};
const float SPRING = ${OPENING.spring.toFixed(2)};
const float ROUND = ${(OPENING.top - OPENING.spring).toFixed(2)};
void main() {
  float calling = vLight.x;
  float open = vLight.y;
  float surge = vLight.z;
  float shown = max( max( calling, open ), surge );
  float t = uTime + vKind.y * 7.0;
  float light = 0.0;
  float cover = 0.0;
  if ( vKind.x < 0.5 ) {
    float up = max( vAt.y - SPRING, 0.0 );
    // Metres to the stones, roughly.
    float rim = up > 0.0 ? ( 1.0 - length( vec2( vAt.x / HALF, up / ROUND ) ) ) * HALF : HALF - abs( vAt.x );
    if ( rim <= 0.0 ) discard;
    vec2 from = vec2( vAt.x, ( vAt.y - 2.7 ) * 0.82 );
    float away = length( from );
    float turn = atan( from.x, from.y );
    // The slit: narrow, as tall as the arch, it breathes.
    float breath = 0.5 + 0.5 * sin( t * 1.9 );
    float wide = ( 0.14 + 0.15 * breath + surge * 0.9 ) * cos( clamp( ( vAt.y - 2.7 ) / 3.3, -1.0, 1.0 ) * 1.5708 );
    float side = abs( vAt.x ) - wide;
    float slit = smoothstep( 0.1, -0.06, side ) + 0.6 * exp( - max( side, 0.0 ) * 2.4 );
    // Threads run from the stones into it.
    float thread = pow( fxNoise( vec2( turn * 5.0, away * 1.3 + t * 1.5 ) ), 3.0 ) * smoothstep( 0.0, 0.9, away );
    float call = ( slit * ( 0.75 + 0.25 * breath ) + thread * 0.9 ) * max( calling, surge );
    // The curtain: slow rings from the middle, sparks that rise, a bright hem.
    float haze = fxNoise( vAt * vec2( 1.1, 0.8 ) + vec2( 0.0, - t * 0.35 ) );
    float rings = 0.5 + 0.5 * sin( away * 4.6 - t * ( 1.5 + surge * 5.0 ) + haze * 3.2 );
    vec2 cell = vAt * 2.6 - vec2( 0.0, t * 0.5 );
    vec2 spot = fract( cell ) - 0.5;
    float star = fxHash( floor( cell ) );
    star = step( 0.8, star ) * smoothstep( 0.2, 0.0, length( spot ) ) * ( 0.5 + 0.5 * sin( t * 3.0 + star * 40.0 ) );
    float hem = exp( - rim * 3.2 );
    float curtain = 0.12 + 0.26 * rings * rings + 0.24 * haze * haze + 0.9 * star + 0.5 * hem + surge * 0.45 * rings;
    light = max( call, curtain * open );
    cover = max( open * ( 0.56 + 0.2 * haze ), calling * ( 0.22 + 0.4 * slit ) );
    // Signs on the inner side of the stones: on a gate that calls they light up one after the other, upwards; an open one has them all.
    float climbs = up > 0.0 ? SPRING + ( 1.5708 - abs( atan( vAt.x / HALF, up / ROUND ) ) ) * 2.4 : vAt.y;
    float step_ = climbs / 0.72;
    vec2 rune = fxRune( floor( fxHash( vec2( floor( step_ ), sign( vAt.x ) + 3.0 ) ) * 15.99 ), vec2( ( 0.72 - rim ) / 0.46, fract( step_ ) * 1.3 - 0.15 ) );
    float wave = fract( t * 0.32 ) * 12.0 - floor( step_ );
    float lit = max( open * 0.55, calling * smoothstep( -0.5, 0.3, wave ) * exp( - max( wave, 0.0 ) * 0.42 ) );
    light = max( light, ( rune.x * 1.5 + rune.y * 0.45 ) * max( lit, surge ) );
    // It stands on the ground, it does not end above it.
    light += exp( - vAt.y * 2.2 ) * 0.35 * shown;
    float soft = smoothstep( 0.0, 0.12, rim );
    light *= soft;
    cover *= soft;
  } else {
    float r = length( vAt );
    if ( r >= 1.0 ) discard;
    float turn = atan( vAt.y, vAt.x );
    float dash = smoothstep( 0.2, 0.45, 0.5 + 0.5 * cos( turn * 9.0 - t * 0.6 ) );
    light = fxBand( r, 0.62, 0.02 ) * 0.7 + fxBand( r, 0.8, 0.03 ) * dash;
    // A ring that draws together: come here.
    float at = 1.0 - fract( t * 0.45 );
    light += fxBand( r, 0.15 + at * 0.8, 0.03 ) * ( 1.0 - at ) * calling * 1.3;
    light += ( 0.14 + surge * 0.5 ) * smoothstep( 0.8, 0.0, r );
    light *= 0.45 * open + 0.9 * calling + surge;
    cover = 0.35 * fxBand( r, 0.71, 0.16 ) * shown;
  }
  vec3 color = uDeep * cover * uDay + mix( uBright, vec3( 1.0 ), clamp( light - 0.75, 0.0, 0.8 ) ) * light * uGain;
  gl_FragColor = vec4( color, 1.0 );
  #include <colorspace_fragment>
  gl_FragColor.a = min( cover + light * 0.25, 0.92 ) * step( 0.001, shown );
}
`;

const UP = new Vector3(0, 1, 0);

export class GateSheets {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly runes: DataTexture = createRuneTexture();
  private lights = new InstancedBufferAttribute(new Float32Array(0), 3);

  constructor() {
    const geometry = new InstancedBufferGeometry();
    const plane = new PlaneGeometry(1, 1);
    geometry.index = plane.index;
    geometry.setAttribute('position', plane.getAttribute('position'));
    this.mesh = new Mesh(
      geometry,
      new ShaderMaterial({
        name: 'portals:gate',
        uniforms: {
          uTime: { value: 0 },
          uGain: { value: 1 },
          uDay: { value: 1 },
          uRunes: { value: this.runes },
          uBright: { value: LIGHT },
          uDeep: { value: DEEP },
        },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
        ...FX_BLENDING,
      }),
    );
    this.mesh.name = 'portals:gate';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
    drawOnceCovered(this.mesh);
  }

  /** Where the arches stand; rare (another zone, the ground is known now). */
  setGates(gates: readonly Gate[]): void {
    const { geometry } = this.mesh;
    geometry.dispose();
    const rows: [number[], number[], number[]] = [[], [], []];
    const kinds: number[] = [];
    const matrix = new Matrix4();
    const add = (seed: number, kind: number) => {
      const e = matrix.elements;
      rows.forEach((row, i) => row.push(e[i]!, e[4 + i]!, e[8 + i]!, e[12 + i]!));
      kinds.push(kind, seed);
    };
    gates.forEach(({ x, y, z, rot, scale, normal }, seed) => {
      const turned = new Quaternion().setFromAxisAngle(UP, rot);
      matrix.compose(new Vector3(x, y, z), turned, new Vector3(scale, scale, scale));
      add(seed, 0);
      const size = SIGN_M * 2 * scale;
      matrix.compose(
        new Vector3(x, y + 0.05, z),
        new Quaternion().setFromUnitVectors(UP, normal),
        new Vector3(size, 1, size),
      );
      add(seed, 1);
    });
    for (const [i, name] of (['iRowX', 'iRowY', 'iRowZ'] as const).entries())
      geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(rows[i]!), 4));
    geometry.setAttribute('iKind', new InstancedBufferAttribute(new Float32Array(kinds), 2));
    this.lights = new InstancedBufferAttribute(new Float32Array(gates.length * 6), 3);
    geometry.setAttribute('iLight', this.lights);
    geometry.instanceCount = gates.length * 2;
  }

  /** One for each gate, in their order. `day` = 1 by day; `gain` as `FxUniforms.uGain`. */
  update(timeS: number, lights: readonly GateLight[], day: number, gain: number): void {
    lights.forEach(({ calling, open, surge }, i) => {
      this.lights.setXYZ(i * 2, calling, open, surge);
      this.lights.setXYZ(i * 2 + 1, calling, open, surge);
    });
    this.lights.needsUpdate = true;
    this.mesh.visible = lights.some((one) => one.calling + one.open + one.surge > 0.002);
    const { uDay, uGain, uTime } = this.mesh.material.uniforms;
    uTime!.value = timeS;
    uDay!.value = day;
    uGain!.value = gain;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.runes.dispose();
  }
}
