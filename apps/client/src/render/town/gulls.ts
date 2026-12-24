/**
 * M6.3 gulls over the harbour (docs/milestones/M6.3.md §6.3): up to `GULLS_MAX` birds circling above
 * the quay and the piers, one instanced mesh. Flight and wing beat are a function of `uTime` in the
 * vertex shader (glide and flap in turns, banked into the curve), nothing runs on the CPU. They
 * roost at night and in heavy rain.
 */
import {
  BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Sphere,
  Vector3,
} from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { hash01 } from '../world/ground-palette';

export const GULLS_MAX = 14;
const GULLS_MEDIUM = 9;
/** Hidden beyond this distance from the camera (m). */
const VIEW_M = 240;

export type GullDetail = 'low' | 'medium' | 'high';

export function gullCount(detail: GullDetail): number {
  return detail === 'high' ? GULLS_MAX : detail === 'medium' ? GULLS_MEDIUM : 0;
}

/**
 * One bird, 1.3 m across: position plus `aPart` = (wing −1/0/1, distance from the shoulder 0–1, tint
 * 0 white … 1 dark tip, beak). Pure.
 */
export function gullGeometry(): { position: Float32Array; part: Float32Array; index: number[] } {
  const v: number[] = [];
  const p: number[] = [];
  const index: number[] = [];
  const vertex = (
    x: number,
    y: number,
    z: number,
    wing: number,
    out: number,
    tint: number,
    beak = 0,
  ) => {
    v.push(x, y, z);
    p.push(wing, out, tint, beak);
    return v.length / 3 - 1;
  };
  // Body: a slim double pyramid from beak to tail.
  const beak = vertex(0, 0.02, 0.42, 0, 0, 0, 1);
  const neck = [
    vertex(0.06, 0, 0.27, 0, 0, 0),
    vertex(0, 0.07, 0.27, 0, 0, 0),
    vertex(-0.06, 0, 0.27, 0, 0, 0),
    vertex(0, -0.06, 0.27, 0, 0, 0),
  ];
  const back = [
    vertex(0.09, 0, -0.04, 0, 0, 0.12),
    vertex(0, 0.09, -0.04, 0, 0, 0.3),
    vertex(-0.09, 0, -0.04, 0, 0, 0.12),
    vertex(0, -0.09, -0.04, 0, 0, 0),
  ];
  const tail = [vertex(0.09, 0.02, -0.42, 0, 0, 0), vertex(-0.09, 0.02, -0.42, 0, 0, 0)];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    index.push(
      beak,
      neck[i]!,
      neck[j]!,
      neck[i]!,
      back[i]!,
      neck[j]!,
      neck[j]!,
      back[i]!,
      back[j]!,
    );
  }
  index.push(
    back[0]!,
    tail[0]!,
    back[1]!,
    back[1]!,
    tail[0]!,
    tail[1]!,
    back[1]!,
    tail[1]!,
    back[2]!,
  );
  index.push(
    back[2]!,
    tail[1]!,
    back[3]!,
    back[3]!,
    tail[1]!,
    tail[0]!,
    back[3]!,
    tail[0]!,
    back[0]!,
  );
  // Wings: shoulder, wrist, dark tip.
  for (const side of [-1, 1]) {
    const a = vertex(side * 0.05, 0.05, 0.16, side, 0, 0.25);
    const b = vertex(side * 0.05, 0.05, -0.12, side, 0, 0.25);
    const c = vertex(side * 0.36, 0.05, 0.2, side, 0.5, 0.35);
    const d = vertex(side * 0.36, 0.05, -0.08, side, 0.5, 0.35);
    const e = vertex(side * 0.74, 0.05, -0.02, side, 1, 1);
    index.push(a, c, b, b, c, d, c, e, d);
  }
  return { position: new Float32Array(v), part: new Float32Array(p), index };
}

const VERTEX = /* glsl */ `
attribute vec4 aPart;
attribute vec4 iOrbit;  // centre x, z, radius, height
attribute vec4 iFlight; // phase, angular speed, wobble, scale
uniform float uTime;
uniform float uAwake;
uniform vec3 uSunDirection;
uniform vec3 uSunColor;
uniform vec3 uSky;
uniform float uDark;
varying vec3 vColor;
varying float vFog;
uniform vec3 uFogColor;
void main() {
  float a = uTime * iFlight.y + iFlight.x;
  float wob = sin( a * 2.3 + iFlight.z * 6.0 );
  float radius = iOrbit.z * ( 1.0 + 0.22 * wob );
  vec3 at = vec3(
    iOrbit.x + sin( a ) * radius,
    iOrbit.w + 1.8 * sin( a * 1.7 + iFlight.z * 9.0 ),
    iOrbit.y + cos( a ) * radius * 0.8 );
  float dir = sign( iFlight.y );
  vec3 ahead = normalize( vec3( cos( a ) * dir, 0.12 * cos( a * 1.7 ), -sin( a ) * 0.8 * dir ) );
  vec3 side = normalize( cross( vec3( 0.0, 1.0, 0.0 ), ahead ) );
  // Banked into the curve.
  vec3 up = normalize( cross( ahead, side ) + side * -0.38 * dir );
  side = normalize( cross( up, ahead ) );
  // Glide, then a few beats.
  float beat = smoothstep( -0.15, 0.45, sin( uTime * 0.55 + iFlight.x * 3.0 ) );
  float flap = sin( uTime * 9.0 + iFlight.x * 5.0 ) * beat * 0.62 + 0.18;
  vec3 local = position;
  local.y += aPart.y * flap * 0.55 - aPart.y * aPart.y * 0.1;
  local.x *= 1.0 - 0.12 * abs( flap ) * aPart.y;
  float s = iFlight.w * uAwake;
  vec3 world = at + ( side * local.x + up * local.y + ahead * local.z ) * s;
  vec3 normal = normalize( up + side * aPart.x * -flap * 0.6 );
  vec4 mv = viewMatrix * vec4( world, 1.0 );
  float lit = 0.35 + 0.65 * abs( dot( normal, uSunDirection ) );
  vec3 white = mix( vec3( 0.92, 0.93, 0.95 ), vec3( 0.16, 0.17, 0.2 ), aPart.z * aPart.z );
  white = mix( white, vec3( 0.9, 0.55, 0.12 ), aPart.w );
  // Ravens (M6.4): black with a cold gloss, beak and all.
  white = mix( white, vec3( 0.05, 0.055, 0.075 ) + 0.03 * aPart.z, uDark );
  vColor = white * ( uSunColor * lit * 0.3 + uSky * 0.45 );
  vFog = 1.0 - exp( mv.z * 0.0022 );
  gl_Position = projectionMatrix * mv;
}
`;

const FRAGMENT = /* glsl */ `
uniform vec3 uFogColor;
varying vec3 vColor;
varying float vFog;
void main() {
  gl_FragColor = vec4( mix( vColor, uFogColor, vFog ), 1.0 );
  #include <colorspace_fragment>
}
`;

export interface Gulls {
  readonly mesh: Mesh;
  setCount(count: number): void;
  update(camera: Vector3): void;
  dispose(): void;
}

/** Birds circling over `centres` (piers, boats); null without any. `ravens` (M6.4): bigger, black, in wide slow rings. */
export function createGulls(
  centres: ReadonlyArray<{ x: number; y: number; z: number }>,
  uniforms: Pick<
    AtmosphereUniforms,
    | 'uTime'
    | 'uSunDirection'
    | 'uSunColor'
    | 'uSkyHorizon'
    | 'uFogColor'
    | 'uNightLights'
    | 'uWetness'
  >,
  ravens = false,
): Gulls | null {
  if (centres.length === 0) return null;
  const bird = gullGeometry();
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(bird.position, 3));
  geometry.setAttribute('aPart', new BufferAttribute(bird.part, 4));
  geometry.setIndex(bird.index);
  const orbit = new Float32Array(GULLS_MAX * 4);
  const flight = new Float32Array(GULLS_MAX * 4);
  for (let i = 0; i < GULLS_MAX; i++) {
    const centre = centres[i % centres.length]!;
    const r = (salt: number) => hash01(i, 17, salt);
    orbit.set(
      [
        centre.x + (r(1) - 0.5) * 8,
        centre.z + (r(2) - 0.5) * 8,
        7 + r(3) * 13,
        centre.y + (ravens ? 9 : 5) + r(4) ** 1.5 * 12,
      ],
      i * 4,
    );
    // Metres per second stay bird-like whatever the radius.
    const speed = ((5.5 + r(6) * 2.5) / (7 + r(3) * 13)) * (ravens ? 0.8 : 1);
    flight.set(
      [
        r(5) * 6.28,
        (r(7) < 0.5 ? -1 : 1) * speed,
        r(8),
        (0.95 + r(9) * 0.35) * (ravens ? 1.12 : 1),
      ],
      i * 4,
    );
  }
  geometry.setAttribute('iOrbit', new InstancedBufferAttribute(orbit, 4));
  geometry.setAttribute('iFlight', new InstancedBufferAttribute(flight, 4));
  geometry.instanceCount = 0;
  const middle = centres
    .reduce<Vector3>((sum, c) => sum.add(new Vector3(c.x, c.y + 12, c.z)), new Vector3())
    .divideScalar(centres.length);
  const reach = Math.max(...centres.map((c) => Math.hypot(c.x - middle.x, c.z - middle.z)));
  geometry.boundingSphere = new Sphere(middle, reach + 36);
  const awake = { value: 1 };
  const material = new ShaderMaterial({
    name: 'town:gulls',
    uniforms: {
      uTime: uniforms.uTime,
      uSunDirection: uniforms.uSunDirection,
      uSunColor: uniforms.uSunColor,
      uSky: uniforms.uSkyHorizon,
      uFogColor: uniforms.uFogColor,
      uAwake: awake,
      uDark: { value: ravens ? 1 : 0 },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    side: 2,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = ravens ? 'town:ravens' : 'town:gulls';
  return {
    mesh,
    setCount(count) {
      geometry.instanceCount = Math.min(Math.max(count, 0), GULLS_MAX);
    },
    update(camera) {
      const night = uniforms.uNightLights.value;
      awake.value = 1 - Math.min(Math.max((night - 0.35) / 0.4, 0), 1);
      mesh.visible =
        geometry.instanceCount > 0 &&
        awake.value > 0.02 &&
        uniforms.uWetness.value < 0.8 &&
        camera.distanceTo(middle) < VIEW_M + reach;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.removeFromParent();
    },
  };
}
