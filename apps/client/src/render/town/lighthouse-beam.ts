/**
 * M6.3 the beam of the lighthouse Vraní oko (docs/milestones/M6.3.md §6.3): two opposite shafts of
 * light turning slowly over land and sea at night, and a flash when one of them passes the eye.
 *
 * One mesh, one draw call: two long quads that turn about their own axis towards the camera (soft
 * across, so no cone edge ever shows) and a camera-facing star at the lantern. Everything happens
 * in the vertex shader from `uTime`, brightness follows `uNightLights` (`beamStrength`); fog and rain make the
 * beam denser. Drawn up to `landmarkViewM`, on `low` too (it is one tiny call).
 */
import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Mesh,
  ShaderMaterial,
  Sphere,
  type Vector3,
} from 'three';
import type { AtmosphereUniforms } from '../atmosphere';

/** Length of a shaft (m) and its half width at the lantern and at the far end. */
export const BEAM_LENGTH_M = 210;
const BEAM_HALF_NEAR_M = 0.9;
const BEAM_HALF_FAR_M = 11;
/** One turn takes this long (s): a flash every half turn. */
export const BEAM_TURN_S = 24;
/** The shafts dip a little, so they brush the town and the waves. */
const BEAM_DIP = 0.035;
const BEAM_COLOR = 0xffe2a8;
const FLASH_RADIUS_M = 9;
/** Segments along a shaft (its width grows along it). */
const SEGMENTS = 10;

/** Yaw of the first shaft (radians, 0 = +z) at a time. Shared with the shader; pure. */
export function beamYaw(timeS: number): number {
  return ((timeS % BEAM_TURN_S) / BEAM_TURN_S) * Math.PI * 2 + BEAM_PHASE;
}
/** At the frozen photo time (100 s) a shaft crosses the view of `raven_beacon`. */
const BEAM_PHASE = 1.15;

/** Brightness of the night lights at which the beam starts and at which it has its full strength. */
const BEAM_FROM = 0.3;
const BEAM_FULL = 0.6;

/**
 * Strength of the beam for the brightness of the night lights (0–1). The day cycle raises its
 * lights through the whole afternoon; without the composer (`low`) that drew a clear shaft in
 * full daylight. From sunset to dawn the beam follows the lights unchanged. Pure.
 */
export function beamStrength(lights: number): number {
  const t = Math.min(Math.max((lights - BEAM_FROM) / (BEAM_FULL - BEAM_FROM), 0), 1);
  return lights * t * t * (3 - 2 * t);
}

/** position = (side −1…1, along 0…1, part: 0/1 = shaft, 2 = flash). */
export function beamGeometry(): BufferGeometry {
  const positions: number[] = [];
  const index: number[] = [];
  for (const part of [0, 1]) {
    const base = positions.length / 3;
    for (let i = 0; i <= SEGMENTS; i++) {
      const t = (i / SEGMENTS) ** 1.6;
      positions.push(-1, t, part, 1, t, part);
    }
    for (let i = 0; i < SEGMENTS; i++) {
      const k = base + i * 2;
      index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const base = positions.length / 3;
  positions.push(-1, -1, 2, 1, -1, 2, 1, 1, 2, -1, 1, 2);
  index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  return geometry;
}

const VERTEX = /* glsl */ `
uniform float uTime;
uniform float uLights;
uniform vec3 uLamp;
uniform float uFade;
varying vec2 vBeam;
varying float vPart;
varying float vGain;
void main() {
  float turn = fract( uTime / ${BEAM_TURN_S.toFixed(1)} ) * 6.2831853 + ${BEAM_PHASE.toFixed(3)};
  vec3 toCam = normalize( cameraPosition - uLamp );
  vPart = position.z;
  if ( position.z < 1.5 ) {
    float yaw = turn + position.z * 3.14159265;
    vec3 dir = normalize( vec3( sin( yaw ), -${BEAM_DIP.toFixed(3)}, cos( yaw ) ) );
    vec3 at = uLamp + dir * position.y * ${BEAM_LENGTH_M.toFixed(1)};
    vec3 view = normalize( cameraPosition - at );
    vec3 side = cross( dir, view );
    float edge = length( side );
    side /= max( edge, 0.02 );
    float half_ = mix( ${BEAM_HALF_NEAR_M.toFixed(2)}, ${BEAM_HALF_FAR_M.toFixed(2)}, position.y );
    vBeam = position.xy;
    // Seen end-on the shaft is only the flash, not a wall of light.
    vGain = uLights * uFade * smoothstep( 0.02, 0.25, edge );
    gl_Position = projectionMatrix * viewMatrix * vec4( at + side * position.x * half_, 1.0 );
  } else {
    // Star at the lantern: always a glow, a bright flash when a shaft points at the camera.
    float facing = max( abs( sin( turn ) * toCam.x + cos( turn ) * toCam.z ), 0.0 );
    float flash = pow( facing, 60.0 );
    vec4 mv = viewMatrix * vec4( uLamp, 1.0 );
    float dist = -mv.z;
    float size = ${FLASH_RADIUS_M.toFixed(1)} * ( 0.35 + 0.65 * flash ) * ( 1.0 + dist * 0.0035 );
    mv.xy += position.xy * size;
    mv.z += 2.5;
    vBeam = position.xy;
    vGain = uLights * uFade * ( 0.55 + 1.6 * flash );
    gl_Position = projectionMatrix * mv;
  }
  if ( vGain < 0.004 ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
}
`;

const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uDense;
varying vec2 vBeam;
varying float vPart;
varying float vGain;
void main() {
  float a;
  if ( vPart < 1.5 ) {
    float across = 1.0 - vBeam.x * vBeam.x;
    // Bright at the lantern, gone before the end of the quad.
    float along = 1.0 - smoothstep( 0.0, 1.0, vBeam.y );
    a = across * across * ( 0.42 / ( 1.0 + vBeam.y * 14.0 ) + 0.035 ) * along * along * uDense;
  } else {
    float r = length( vBeam );
    if ( r > 1.0 ) discard;
    float rays = max( 0.0, 1.0 - abs( vBeam.x * vBeam.y ) * 26.0 ) * ( 1.0 - r );
    a = exp( -r * r * 14.0 ) * 1.5 + exp( -r * r * 3.5 ) * ( 1.0 - r ) * 0.3 + rays * 0.35;
  }
  gl_FragColor = vec4( uColor * a * vGain, 1.0 );
  #include <colorspace_fragment>
}
`;

export interface LighthouseBeam {
  readonly mesh: Mesh;
  /** Hidden beyond this distance from the camera (m). */
  setView(maxM: number): void;
  update(camera: Vector3): void;
  dispose(): void;
}

/** Beam of a lantern at `lamp` (world). */
export function createLighthouseBeam(
  lamp: Vector3,
  uniforms: Pick<AtmosphereUniforms, 'uTime' | 'uNightLights' | 'uWetness'>,
): LighthouseBeam {
  const geometry = beamGeometry();
  geometry.boundingSphere = new Sphere(lamp.clone(), BEAM_LENGTH_M);
  const fade = { value: 1 };
  const lights = { value: 0 };
  const dense = { value: 1 };
  const material = new ShaderMaterial({
    name: 'town:beam',
    uniforms: {
      uTime: uniforms.uTime,
      uLights: lights,
      uLamp: { value: lamp.clone() },
      uColor: { value: new Color(BEAM_COLOR) },
      uFade: fade,
      uDense: dense,
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: 2,
    blending: AdditiveBlending,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'town:beam';
  mesh.renderOrder = 12;
  let maxM = Infinity;
  return {
    mesh,
    setView(value) {
      maxM = value;
    },
    update(camera) {
      const distance = camera.distanceTo(lamp);
      fade.value = 1 - Math.min(Math.max((distance - maxM * 0.8) / (maxM * 0.2), 0), 1);
      // Rain and wet air catch more light.
      dense.value = 1 + uniforms.uWetness.value * 0.9;
      lights.value = beamStrength(uniforms.uNightLights.value);
      mesh.visible = lights.value > 0.01 && fade.value > 0;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.removeFromParent();
    },
  };
}
