/**
 * R2.4 (docs/modules/client-encounters.md): the fire of an encounter. In the bowl it says how things stand by its size: a few low tongues =
 * nothing to do, a tall fire = it calls, only a glow = the fire walks around the arena in the shape of somebody. Orange as long as it
 * is the old grief, turquoise once it was let go. Round the arena a low hem of flames shows where the fight ends; it rises where the
 * character comes near, with every phase, and all round when something great happens; turquoise when he was let go. One draw call each,
 * the same on every preset.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  Vector3,
} from 'three';
import { FX_BLENDING, FX_HEAD } from '../fx/shared';

/** Of a fire of power 1 (m). */
const FIRE = { width: 2.3, height: 3.1 } as const;

const FIRE_VERTEX = /* glsl */ `
uniform vec3 uPlace;
uniform float uPower;
varying vec2 vAt;
void main() {
  vAt = vec2( position.x * 2.0, position.y + 0.5 );
  // Upright, turned to the camera only round the vertical.
  vec3 away = cameraPosition - uPlace;
  vec3 side = normalize( vec3( away.z, 0.0, - away.x ) + vec3( 1e-4, 0.0, 0.0 ) );
  float size = 0.45 + 0.55 * uPower;
  vec3 at = uPlace + side * position.x * ${FIRE.width.toFixed(2)} * size;
  at.y += vAt.y * ${FIRE.height.toFixed(2)} * ( 0.16 + 0.84 * uPower );
  // Seen from above the fire leans back, or it would be a line.
  at -= normalize( vec3( away.x, 0.0, away.z ) + 1e-4 ) * vAt.y * uPower * 0.7;
  gl_Position = projectionMatrix * viewMatrix * vec4( at, 1.0 );
}
`;
const FIRE_FRAGMENT = /* glsl */ `
${FX_HEAD}
uniform float uPower;
uniform float uCalm;
varying vec2 vAt;
void main() {
  float x = vAt.x;
  float y = vAt.y;
  float t = uTime * mix( 1.0, 0.55, uCalm );
  float lick = fxNoise( vec2( x * 2.4 + 3.0, y * 2.6 - t * 2.3 ) ) - 0.5;
  float fine = fxNoise( vec2( x * 5.5 - 9.0, y * 5.0 - t * 3.6 ) ) - 0.5;
  x += ( lick * 0.75 + fine * 0.3 ) * ( 0.25 + y );
  // Three tongues that lean on each other.
  float body = 0.0;
  for ( int i = 0; i < 3; i ++ ) {
    float own = float( i ) - 1.0;
    float tall = i == 1 ? 1.0 : 0.62 + 0.12 * sin( t * 2.7 + own * 2.0 );
    float up = y / tall;
    float wide = ( i == 1 ? 0.46 : 0.3 ) * pow( max( 1.0 - up, 0.0 ), 0.72 ) * ( 0.75 + 0.6 * min( up * 4.0, 1.0 ) );
    body = max( body, ( 1.0 - abs( x - own * 0.36 ) / max( wide, 0.02 ) ) * step( up, 1.0 ) );
  }
  body = clamp( body + ( lick + fine ) * 0.5 * y, 0.0, 1.0 );
  // Tongues torn off high up end before the borders of the plane, or its straight edges show from near by.
  body *= ( 1.0 - smoothstep( 0.7, 1.0, abs( vAt.x ) ) ) * ( 1.0 - smoothstep( 0.8, 1.0, y ) );
  if ( body <= 0.01 || uPower < 0.02 ) discard;
  float heart = smoothstep( 0.35, 0.95, body ) * ( 1.0 - y * 0.75 );
  vec3 outer = mix( vec3( 1.0, 0.23, 0.03 ), vec3( 0.03, 0.62, 0.56 ), uCalm );
  vec3 inner = mix( vec3( 1.0, 0.78, 0.3 ), vec3( 0.72, 1.0, 0.93 ), uCalm );
  vec3 color = mix( outer, inner, heart );
  float a = smoothstep( 0.0, 0.42, body ) * ( 1.0 - smoothstep( 0.55, 1.0, y ) * 0.7 );
  gl_FragColor = vec4( color * uGain * ( 0.85 + 0.5 * heart ), 1.0 );
  #include <colorspace_fragment>
  gl_FragColor = vec4( gl_FragColor.rgb * a, a * 0.62 );
}
`;

export class BowlFire {
  readonly mesh: Mesh<PlaneGeometry, ShaderMaterial>;

  constructor() {
    this.mesh = new Mesh(
      new PlaneGeometry(1, 1),
      new ShaderMaterial({
        name: 'encounters:fire',
        uniforms: {
          uTime: { value: 0 },
          uGain: { value: 1 },
          uDay: { value: 1 },
          uPlace: { value: new Vector3() },
          uPower: { value: 0 },
          uCalm: { value: 0 },
        },
        vertexShader: FIRE_VERTEX,
        fragmentShader: FIRE_FRAGMENT,
        side: DoubleSide,
        ...FX_BLENDING,
      }),
    );
    this.mesh.name = 'encounters:fire';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  place(x: number, y: number, z: number): void {
    (this.mesh.material.uniforms.uPlace!.value as Vector3).set(x, y, z);
  }

  update(timeS: number, power: number, calm: number, gain: number): void {
    const { uCalm, uGain, uPower, uTime } = this.mesh.material.uniforms;
    uTime!.value = timeS;
    uPower!.value = power;
    uCalm!.value = calm;
    uGain!.value = gain;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

// --- the hem of the arena --------------------------------------------------------------------------

const HEM_PIECES = 160;
/** Tongues of the hem (m): usual, and where the character comes near. */
const HEM_M = [0.55, 1.7] as const;
/** So much higher in the last phase, and when it surges (m). */
const HEM_HOT_M = 0.75;
const HEM_SURGE_M = 4.2;
/** From here on it rises (m from the character). */
const HEM_NEAR_M = 5.5;

const HEM_VERTEX = /* glsl */ `
attribute vec2 aHem; // metres along, 0 = ground 1 = tip
uniform vec2 uSelf;
uniform float uShown;
uniform float uHeat;
uniform float uSurge;
varying vec2 vAt;
varying float vNear;
void main() {
  vNear = 1.0 - smoothstep( 1.0, ${HEM_NEAR_M.toFixed(1)}, distance( position.xz, uSelf ) );
  vAt = aHem;
  vec3 at = position;
  float tall = mix( ${HEM_M[0].toFixed(2)} + ${HEM_HOT_M.toFixed(2)} * uHeat, ${HEM_M[1].toFixed(2)}, vNear );
  at.y += 0.03 + aHem.y * ( tall + ${HEM_SURGE_M.toFixed(2)} * uSurge ) * uShown;
  gl_Position = projectionMatrix * viewMatrix * vec4( at, 1.0 );
}
`;
const HEM_FRAGMENT = /* glsl */ `
${FX_HEAD}
uniform float uShown;
uniform float uHeat;
uniform float uSurge;
uniform vec3 uColor;
varying vec2 vAt;
varying float vNear;
void main() {
  float y = vAt.y;
  float lick = fxNoise( vec2( vAt.x * 2.1, y * 1.6 - uTime * 1.5 ) );
  float fine = fxNoise( vec2( vAt.x * 5.3 + 7.0, y * 2.2 - uTime * 2.4 ) );
  float body = lick * 0.7 + fine * 0.4 - y * 0.75;
  float a = smoothstep( 0.08, 0.5, body ) * min( 0.42 + 0.22 * uHeat + 0.5 * vNear + 0.6 * uSurge, 1.0 );
  // The line on the ground is always whole.
  a = max( a, smoothstep( 0.12, 0.02, y ) * 0.75 );
  a *= uShown;
  if ( a < 0.01 ) discard;
  gl_FragColor = vec4( uColor * uGain * ( 0.6 + 0.5 * max( vNear, uSurge ) + 0.2 * uHeat ), 1.0 );
  #include <colorspace_fragment>
  gl_FragColor = vec4( gl_FragColor.rgb * a, a * 0.35 );
}
`;

/** Pale gold, warmer with every phase, but never the orange of a blow; turquoise belongs to the end. */
const HEM_COLORS = {
  pale: new Color('#ffdc9a'),
  hot: new Color('#ffbd62'),
  calm: new Color('#5ff0dc'),
} as const;

/** How the hem burns. */
export interface HemLook {
  /** 0-1: how far it has risen. */
  readonly shown: number;
  /** 0 = the first phase, 1 = the last one. */
  readonly heat: number;
  /** 0-1: it flares up all round. */
  readonly surge: number;
  /** He was let go. */
  readonly calm: boolean;
}

export class ArenaHem {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;

  constructor(
    { radius, x, z }: { readonly x: number; readonly z: number; readonly radius: number },
    heightAt: (x: number, z: number) => number,
  ) {
    const count = (HEM_PIECES + 1) * 2;
    const position = new BufferAttribute(new Float32Array(count * 3), 3);
    const hem = new BufferAttribute(new Float32Array(count * 2), 2);
    const index: number[] = [];
    for (let i = 0; i <= HEM_PIECES; i += 1) {
      const angle = (i / HEM_PIECES) * Math.PI * 2;
      const [px, pz] = [x + Math.sin(angle) * radius, z + Math.cos(angle) * radius];
      const y = heightAt(px, pz);
      for (const up of [0, 1]) {
        position.setXYZ(i * 2 + up, px, y, pz);
        // The noise of the hem closes on itself: its last piece lies over the first one.
        hem.setXY(i * 2 + up, Math.min(angle, Math.PI * 2 - angle) * radius, up);
      }
      if (i < HEM_PIECES) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', position);
    geometry.setAttribute('aHem', hem);
    geometry.setIndex(index);
    this.mesh = new Mesh(
      geometry,
      new ShaderMaterial({
        name: 'encounters:hem',
        uniforms: {
          uTime: { value: 0 },
          uGain: { value: 1 },
          uDay: { value: 1 },
          uShown: { value: 0 },
          uHeat: { value: 0 },
          uSurge: { value: 0 },
          uSelf: { value: new Vector2(1e6, 1e6) },
          uColor: { value: HEM_COLORS.pale.clone() },
        },
        vertexShader: HEM_VERTEX,
        fragmentShader: HEM_FRAGMENT,
        side: DoubleSide,
        ...FX_BLENDING,
      }),
    );
    this.mesh.name = 'encounters:hem';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  update(
    timeS: number,
    { calm, heat, shown, surge }: HemLook,
    gain: number,
    self: { readonly x: number; readonly z: number } | null,
  ): void {
    const { uColor, uGain, uHeat, uSelf, uShown, uSurge, uTime } = this.mesh.material.uniforms;
    uTime!.value = timeS;
    uShown!.value = shown;
    uHeat!.value = heat;
    uSurge!.value = surge;
    const color = uColor!.value as Color;
    if (calm) color.copy(HEM_COLORS.calm);
    else color.lerpColors(HEM_COLORS.pale, HEM_COLORS.hot, heat);
    uGain!.value = gain;
    if (self) (uSelf!.value as Vector2).set(self.x, self.z);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
